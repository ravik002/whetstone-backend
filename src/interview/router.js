// Conditional edge after `evaluate`. Reads state only, never changes it.
function route(state) {
  const { score } = state.lastEval;

  // 1. A partial answer (5-7) to a MAIN question gets one probe (even on the last question).
  // 2. A follow-up never triggers another follow-up.
  if (!state.isFollowUp && score >= 5 && score <= 7) return "followUp";

  // 3. Stop once the main-question budget is used up.
  if (state.mainCount >= state.maxQuestions) return "finalReport";

  // 4. Otherwise keep going.
  return "askQuestion";
}

module.exports = { route };