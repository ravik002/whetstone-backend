const z = require('zod');


const answerSchema = z.object({
    thread_id: z.uuid(),
    answer: z.string().trim().min(1, "Answer cannot be empty"),
})

module.exports = { answerSchema };