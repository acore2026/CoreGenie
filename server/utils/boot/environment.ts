import dotenv from "dotenv";
dotenv.config(
  process.env.NODE_ENV === "development" ? { path: ".env.development" } : {}
);
