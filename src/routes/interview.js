const router = require("express").Router();
const { validate } = require("../middlewares/validate");
const { answerSchema } = require("../models/requestMapper");
// const llm = require("../config/llm");
const handler = () => {};

router.post("/answer", validate(answerSchema), handler)