const { StateGraph, START, END, MemorySaver } = require("@langchain/langgraph");
const { InterviewStateSchema } = require("./state");
const { askQuestion, getAnswer, evaluate, followUp, finalReport } = require("./nodes");
const { route } = require("./router");

const app = new StateGraph(InterviewStateSchema)
  .addNode("askQuestion", askQuestion)
  .addNode("getAnswer", getAnswer)
  .addNode("evaluate", evaluate)
  .addNode("followUp", followUp)
  .addNode("finalReport", finalReport)

  .addEdge(START, "askQuestion")
  .addEdge("askQuestion", "getAnswer")
  .addEdge("getAnswer", "evaluate")
  .addConditionalEdges("evaluate", route, ["followUp", "askQuestion", "finalReport"])
  .addEdge("followUp", "getAnswer")
  .addEdge("finalReport", END)

  .compile({ checkpointer: new MemorySaver() });

module.exports = app;