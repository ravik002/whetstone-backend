# Mock Interview Coach: LangGraph POC Design

## 1. Purpose

A learning project to understand LangGraph, not a product. The coach interviews you on a topic, scores each answer, adapts difficulty, and produces a final report.

**LangGraph concepts this POC exercises**

| Concept | Where it shows up |
|---|---|
| Custom state + reducers | `history` appends, other keys overwrite |
| Nodes as `(state) => patch` | every node |
| Conditional edges | router after `evaluate` |
| Cycles with a stop condition | question loop, capped by `maxQuestions` |
| `interrupt()` + `Command({resume})` | waiting for the human's answer |
| Checkpointer (`thread_id`) | the interview session |
| Structured output | evaluation must be machine-readable |
| Streaming (phase 3) | node-level progress |

**Non-goals:** tools, web search, RAG, auth, multi-user, fancy UI. A terminal client or a bare HTML page is enough.

---

## 2. Behaviour in one paragraph

You pick a topic (e.g. "SQL"). The coach asks a question and pauses. You answer. The coach scores the answer (0-10) and gives feedback. Then, based on the score: strong answer -> harder next question; weak -> easier; partial -> one follow-up probing the gap. After `maxQuestions` main questions it writes a report: average score, strengths, weak areas, study plan.

### Example (topic: SQL, maxQuestions: 2, start difficulty 2)

| # | Step | Result |
|---|---|---|
| 1 | `askQuestion` | "Difference between WHERE and HAVING?" (difficulty 2) |
| 2 | `getAnswer` pauses; you reply "WHERE filters rows, HAVING filters groups after GROUP BY" | answer stored |
| 3 | `evaluate` | score 9, history has 1 entry |
| 4 | router: score >= 8, 1 of 2 main questions asked | difficulty -> 3, back to `askQuestion` |
| 5 | `askQuestion` | "Second-highest salary per department?" |
| 6 | you reply "ORDER BY and LIMIT 1 OFFSET 1" | `evaluate`: score 5, misses per-department part |
| 7 | router: partial (5-7) on a main question | `followUp`: "How could DENSE_RANK() OVER (PARTITION BY ...) help?" (2 of 2 main questions asked) |
| 8 | you answer correctly | `evaluate`: score 8; follow-up answered and main budget used up, so `finalReport` |
| 9 | `finalReport` | avg 7.3; weak: window functions; study plan |

---

## 3. Graph

```
START -> askQuestion -> getAnswer (interrupt) -> evaluate --(router)--+--> askQuestion
                              ^                                       |
                              |                                       +--> followUp ---+
                              +-----------------------------------------------------+ |
                                                                      |               |
                                                                      +--> finalReport -> END
```

Precisely: `followUp` has an edge back to `getAnswer`. `evaluate` is the only node with a conditional edge.

| Edge | Type |
|---|---|
| START -> askQuestion | static |
| askQuestion -> getAnswer | static |
| getAnswer -> evaluate | static |
| evaluate -> {askQuestion, followUp, finalReport} | **conditional** (`route`) |
| followUp -> getAnswer | static |
| finalReport -> END | static |

---

## 4. State

Defined with `Annotation.Root`. Each key has a reducer (how an update merges) and a default.

| Key | Type | Reducer | Purpose |
|---|---|---|---|
| `topic` | string | overwrite | interview subject, set at start |
| `difficulty` | 1-3 | overwrite | current level |
| `maxQuestions` | number | overwrite | stop condition |
| `mainCount` | number | overwrite | main questions asked so far (follow-ups excluded) |
| `isFollowUp` | boolean | overwrite | true while the current question is a probe |
| `question` | string | overwrite | question awaiting an answer |
| `answer` | string | overwrite | latest human answer |
| `lastEval` | `{score, feedback, missingPoints}` | overwrite | latest evaluation, used by the router |
| `history` | `Entry[]` | **append** | permanent record of every Q&A |
| `report` | string | overwrite | final output |

`Entry = { question, answer, score, feedback, difficulty, isFollowUp }`

**Why `history` is separate from `question`/`answer`:** `question` and `answer` are scratch space for the current turn. `history` is the durable record, so it is the only thing that needs an append reducer and the only thing `finalReport` reads.

**Design rule:** the router must decide from state values (`lastEval.score`, `mainCount`, `isFollowUp`), never from LLM free text.

---

## 5. Nodes

All nodes are `(state) => partialUpdate`. They never mutate state.

### `askQuestion`
- Reads: `topic`, `difficulty`, `history`
- LLM prompt: "Ask one interview question on {topic} at difficulty {n}. Do not repeat any of these: {previous questions}."
- Writes: `question`, `mainCount: mainCount + 1`, `isFollowUp: false`

### `getAnswer`
- Calls `interrupt({ question })` and returns `{ answer: <resume value> }`.
- **Keep it tiny.** On resume, LangGraph re-runs the node from its first line, so any side effect placed before `interrupt()` runs twice. (Verified: pausing and resuming executes the node again.)

### `evaluate`
- Reads: `question`, `answer`, `topic`, `difficulty`
- LLM with structured output (zod): `{ score: 0-10, feedback: string, missingPoints: string[] }`
- Writes: `lastEval`, and `history: [entry]` (the append reducer adds it)

### `followUp`
- Reads: `question`, `answer`, `lastEval.missingPoints`
- LLM prompt: "Ask one short question that probes this gap: {missingPoints[0]}."
- Writes: `question`, `isFollowUp: true`
- Does not change `mainCount`. This keeps the stop condition about main questions only.

### `finalReport`
- Reads: `history`
- LLM prompt: summarise into average score, strengths, weak areas, 3 study items.
- Writes: `report`. Compute the average in code and pass it to the LLM rather than asking it to do arithmetic.

---

## 6. Router (the conditional edge)

```js
function route(state) {
  const { score } = state.lastEval;

  // 1. A partial answer to a MAIN question gets one probe (even on the last question)
  // 2. A follow-up never triggers another follow-up
  if (!state.isFollowUp && score >= 5 && score <= 7) {
    return "followUp";
  }
  if (state.mainCount >= state.maxQuestions) return "finalReport";
  return "askQuestion";
}
```

Rules, in the order they apply:

1. Partial answer (5-7) on a **main** question -> `followUp`. This applies even to the last main question; the follow-up's own evaluation then ends the interview via rule 2.
2. `mainCount >= maxQuestions` -> `finalReport`.
3. Otherwise -> `askQuestion`.

**Difficulty adjustment** is a state change, so it belongs in a node, not the router. Do it inside `evaluate`'s returned patch:
`score >= 8 -> difficulty + 1`, `score <= 4 -> difficulty - 1`, clamped to 1-3. Routers should only read state and choose a path.

**Edge case to decide on:** a follow-up score is recorded in `history` but should not move difficulty. Guard with `!isFollowUp` when adjusting.

---

## 7. Human-in-the-loop flow

```
POST /interview/start  {topic}
  -> thread_id = uuid
  -> app.invoke({topic, difficulty:2, maxQuestions:3}, cfg)
  -> result.__interrupt__[0].value.question   // first question

POST /interview/answer {thread_id, answer}
  -> app.invoke(new Command({ resume: answer }), cfg)
  -> if result.__interrupt__   -> return {evaluation: result.lastEval, nextQuestion}
  -> else                      -> return {report: result.report}
```

Verified behaviour in the installed version:
- A paused `invoke` returns normally, with `result.__interrupt__` as an array of `{ id, value }`.
- `app.getState(cfg).next` is `["getAnswer"]` while paused and `[]` when finished. Use this to tell "waiting" from "done".
- The interrupt requires a checkpointer. Without one, `interrupt()` throws.

`thread_id` = the interview session. A client that sends it again continues the same interview.

---

## 8. Persistence

- **Phase 1:** `MemorySaver`. Fine for development, lost on restart.
- **Phase 2:** a DB-backed checkpointer (SQLite is the lightest option; `@langchain/langgraph-checkpoint-sqlite`, confirm the API in its README). Test by killing the server mid-interview and resuming with the same `thread_id`.

---

## 9. Prompting and model notes

- Reuse your `llm.js` (Gemini, `temperature: 0`). For `evaluate`, `temperature: 0` keeps scoring consistent.
- Use `llm.withStructuredOutput(zodSchema)` for `evaluate`. Plain `llm.invoke` is fine for question and report nodes.
- **Scoring rubric in the prompt**: give anchors (0-3 wrong, 4-5 partly right, 6-7 mostly right with gaps, 8-10 complete and precise). Without anchors, scores drift.
- Treat prompts as suggestions. Clamp the score to 0-10 and difficulty to 1-3 in code.
- Question variety: pass the list of previous questions into `askQuestion` so it avoids repeats.

---

## 10. Suggested file structure (extends the existing repo)

```
whetstone/
├── src/
│   ├── config/
│   │   └── llm.js            # Gemini client (the only provider-specific file)
│   ├── interview/
│   │   ├── state.js          # Annotation.Root: state keys + reducers
│   │   ├── nodes.js          # askQuestion, getAnswer, evaluate, followUp, finalReport
│   │   ├── router.js         # route(): the conditional edge
│   │   ├── graph.js          # StateGraph wiring + compile → exports `app`
│   │   └── prompts.js        # prompt strings and rubric
│   ├── routes/
│   │   └── interview.js      # POST /interview/start, /interview/answer (phase 2)
│   └── server.js             # Express bootstrap
├── test-interview.js         # terminal driver: invoke / resume loop (phase 1)
├── llm-check.js              # one-off smoke test for your API key
├── .env                      # secrets (gitignored)
├── .env.example              # template, committed
├── .gitignore
├── README.md
└── package.json

```

### The separation follows the design:

- `state.js` is the data.
- `nodes.js` and router.js are behaviour.
- `graph.js` is the wiring.
- `routes/` is transport.

---

## 11. Implementation plan

**Phase 1: the graph (weekend 1)**
1. State and reducers.
2. Stub nodes with hardcoded returns (no LLM). Wire edges and the router. Run it with `MemorySaver` and the terminal driver. Confirm the interrupt/resume loop works.
3. Replace stubs with LLM calls one node at a time, starting with `evaluate`.

**Phase 2: persistence and API (weekend 2)**
4. Express routes `/start` and `/answer`.
5. SQLite checkpointer, kill-and-resume test.
6. `recursionLimit` set explicitly and tested.

**Phase 3: polish**
7. Streaming node progress (`stream` with `streamMode: "updates"`).
8. LangSmith tracing.
9. Optional: a `getState` endpoint to show the session so far.

**Debugging tip:** build with stubs first. Most LangGraph bugs are wiring and state bugs, and they are much easier to see when no LLM is involved.

---

## 12. Test checklist

- [ ] A strong answer raises difficulty; a weak one lowers it; both clamp at the bounds.
- [ ] A partial answer produces exactly one follow-up, never two in a row.
- [ ] Follow-ups do not count towards `maxQuestions` and do not change difficulty.
- [ ] The interview always terminates, even if the evaluator always returns 6.
- [ ] Stopping the server and resuming with the same `thread_id` continues correctly (phase 2).
- [ ] `history` after finishing has one entry per answered question, in order.
- [ ] The `getAnswer` node has no side effects before `interrupt()`.

---

## 13. Open decisions (decide while implementing)

1. Topic input: free text, or a fixed list? (Free text is simpler.)
2. Does the user see the score after each answer, or only in the final report?
3. `maxQuestions` as a user setting, or a constant?
4. Allow "skip question" as a special answer? (Would add a router branch.)

---

## 14. Interview-ready summary

"I built an interview coach as a LangGraph state machine. State has typed keys with reducers, nodes return patches, and a conditional edge routes on the evaluation score. The human's answer is collected with `interrupt()`, and a checkpointer keyed by `thread_id` makes the session resumable, even across server restarts with a durable store. I deliberately kept routing decisions in code, based on state, and used the LLM only for generating and scoring."