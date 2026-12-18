require("dotenv").config();
const express = require("express");
const interviewRoute = require("./routes/interview");

const app = express();
app.use(express.json());
app.use("/interview", interviewRoute);

app.use((err, _req, res, _next) => {
  if (err.isAppError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }
  console.error(err);  // full detail stays in the logs
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Interview coach server running on port ${PORT}`));