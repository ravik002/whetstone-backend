require('dotenv').config();
const { ChatGoogleGenerativeAI } = require("@langchain/google-genai");


/**
 * Creates a new instance of the ChatGoogleGenerativeAI model with the specified temperature.
 */
const createLLM = (temperature = 0) => {
  return new ChatGoogleGenerativeAI({
    model: "gemini-2.5-flash",
    temperature,
  });
}

// Initialize the default LLM instance with a temperature of 0 for deterministic responses.
const llm = createLLM(0);

module.exports = { llm, createLLM };