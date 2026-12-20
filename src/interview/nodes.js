const { interrupt } = require("@langchain/langgraph");
const { llm, createLLM } = require("../config/llm");
const { EvaluationSchema } = require("./state");
const prompts = require("./prompts");

// ---------- models ----------
const creativeLlm = createLLM(0.8); // varied questions
const evaluator = llm.withStructuredOutput(EvaluationSchema); // temperature 0, reply validated by zod

// ---------- helpers (private) ----------
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// Gemini normally returns a string, but content can also be a list of parts.
function textOf(message) {
  const c = message.content;
  const text = typeof c === "string" ? c : c.map((p) => (typeof p === "string" ? p : p.text ?? "")).join("");
  const out = text.trim();
  if (!out) throw new Error("Model returned an empty response");
  return out;
}

// One retry for transient failures (empty reply, malformed structured output, network blip).
// NEVER wrap interrupt() in this: interrupt works by throwing, and catching it would break the pause.
async function withRetry(fn, attempts = 2) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

// All numbers in the report are computed here, not by the LLM.
function computeStats(history) {
  const scores = history.map((h) => h.score);
  const average = scores.reduce((a, b) => a + b, 0) / scores.length;
  const brief = (h) => ({ question: h.question, score: h.score, feedback: h.feedback });
  return {
    answers: history.length,
    average: Math.round(average * 10) / 10,
    strong: history.filter((h) => h.score >= 8).map(brief),
    weak: history.filter((h) => h.score <= 5).map(brief),
  };
}

// ---------- nodes: (state) => patch. Never mutate `state`. ----------

async function askQuestion(state) {
  const asked = state.history.filter((h) => !h.isFollowUp).map((h) => h.question);
  const question = await withRetry(async () =>
    textOf(
      await creativeLlm.invoke([
        ["system", prompts.QUESTION_SYSTEM],
        ["human", prompts.questionRequest({ topic: state.topic, difficulty: state.difficulty, asked })],
      ])
    )
  );
  return { question, mainQuestionCount: state.mainQuestionCount + 1, isFollowUp: false };
}

// Keep this node tiny. On resume LangGraph re-runs it from the first line,
// so anything placed before interrupt() would run twice.
function getAnswer(state) {
  const answer = interrupt({ question: state.question });
  return { answer };
}

async function evaluate(state) {
  const raw = await withRetry(() =>
    evaluator.invoke([
      ["system", prompts.EVALUATOR_SYSTEM],
      [
        "human",
        prompts.evaluationRequest({
          topic: state.topic,
          difficulty: state.difficulty,
          question: state.question,
          answer: state.answer,
        }),
      ],
    ])
  );

  // The router uses bands 5-7 / >=8 / <=4, so a fractional score like 7.5 would fall between bands.
  const score = clamp(Math.round(raw.score), 0, 10);
  const evaluation = { score, feedback: raw.feedback, missingPoints: raw.missingPoints };

  // Difficulty moves only after a MAIN question, never after a follow-up.
  let difficulty = state.difficulty;
  if (!state.isFollowUp) {
    if (score >= 8) difficulty = clamp(difficulty + 1, 1, 3);
    else if (score <= 4) difficulty = clamp(difficulty - 1, 1, 3);
  }

  return {
    lastEval: evaluation,
    history: [
      {
        question: state.question,
        answer: state.answer,
        score,
        feedback: evaluation.feedback,
        difficulty: state.difficulty, // the difficulty this question was asked at
        isFollowUp: state.isFollowUp,
      },
    ],
    difficulty,
  };
}

async function followUp(state) {
  const gap = state.lastEval.missingPoints[0] ?? "the weakest part of the answer";
  const question = await withRetry(async () =>
    textOf(
      await creativeLlm.invoke([
        ["system", prompts.FOLLOWUP_SYSTEM],
        [
          "human",
          prompts.followUpRequest({ topic: state.topic, question: state.question, answer: state.answer, gap }),
        ],
      ])
    )
  );
  return { question, isFollowUp: true };
}

async function finalReport(state) {
  const stats = computeStats(state.history);
  const coaching = await withRetry(async () =>
    textOf(
      await llm.invoke([
        ["system", prompts.REPORT_SYSTEM],
        ["human", prompts.reportRequest({ topic: state.topic, stats })],
      ])
    )
  );
  const header = `Average score: ${stats.average}/10 across ${stats.answers} answers`;
  return { report: `${header}\n\n${coaching}` };
}

module.exports = { askQuestion, getAnswer, evaluate, followUp, finalReport, computeStats };