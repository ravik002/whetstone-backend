const { StateSchema, ReducedValue } = require('@langchain/langgraph');
const z = require('zod');

// Result of evaluating one answer.
// Also reused later as the LLM's structured-output schema in the evaluate node.
const EvaluationSchema = z.object({
    score: z.number().int().min(0).max(10),
    feedback: z.string(),
    missingPoints: z.array(z.string()),
});

// One permanent record per answered question.
const HistoryValueSchema = z.object({
    question: z.string(),
    answer: z.string(),
    score: z.number().int().min(0).max(10),
    feedback: z.string(),
    difficulty: z.number().int().min(1).max(3),
    isFollowUp: z.boolean(),
})

// Nodes never mutate state. They return a patch and the reducer merges it.
const InterviewStateSchema = new StateSchema({

    topic: z.string(),
    maxQuestions: z.number().int().min(1).max(10),

    difficulty: z.number().int().min(1).max(3).default(2),
    mainQuestionCount: z.number().int().min(0).default(0),
    isFollowUp: z.boolean().default(false),

    question: z.string().optional(),
    answer: z.string().optional(),
    lastEval: EvaluationSchema.optional(),

    history: new ReducedValue(
        z.array(HistoryValueSchema).default(() => []),
        { reducer: (existing, update) => existing.concat(update)}
    ),

    report: z.string().optional(),
});

module.exports = { InterviewStateSchema, EvaluationSchema, HistoryValueSchema };