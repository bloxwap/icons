import { readFileSync } from "fs";
import type { Request, Response, NextFunction } from "express";
import { rateLimit } from "express-rate-limit";
import { init as sentryInit, Handlers as sentryHandlers } from "@sentry/node";
import { config } from "dotenv";
config();

import { rootHandler } from "./routes";
import { purgeHandler } from "./routes/purge";
import { tokensHandler, geckoTokensHandler } from "./routes/icons/tokens";
import { fetchAndStoreTokensHandler } from "./routes/icons/fetch-and-store-tokens";
import { handleEquityCountryFlagResize, handleEquityImageResize, handleImageResize } from "./utils/image-resize";
import { MAX_AGE_1_YEAR, MAX_AGE_4_HOURS } from "./utils/cache-control-helper";
import { sanitizeLogValue } from "./utils/admin-auth";

const express: typeof import("express") = require("express");

const app = express();
app.disable("x-powered-by");

const adminRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

sentryInit({ dsn: process.env.SENTRY_DSN });

app.use(sentryHandlers.requestHandler());

const logger = (req: Request, res: Response, next: NextFunction) => {
  const ip = sanitizeLogValue(req.socket?.remoteAddress ?? "unknown");
  const method = sanitizeLogValue(req.method);
  const url = sanitizeLogValue(req.url);
  const start = Date.now();

  res.on("finish", () => {
    const duration = Date.now() - start;
    const status = res.statusCode;
    console.log("[%s][%d][%s][%dms] %s", method, status, ip, duration, url);
  });

  next();
};
app.use(logger);
app.use(express.json());

app.use(
  express.static("public", {
    setHeaders: (res) => {
      res.set({
        "Cache-Control": MAX_AGE_1_YEAR,
        "CDN-Cache-Control": MAX_AGE_1_YEAR,
      });
    },
  }),
);

app.get("/", rootHandler);
app.post("/purge", adminRateLimiter, purgeHandler);
app.get("/icons/tokens/gecko/:geckoId", geckoTokensHandler);
app.get("/icons/tokens/:chainId/:tokenAddress", tokensHandler);
let notFoundBuffer: Buffer | null = null;
const getNotFoundBuffer = () => {
  if (!notFoundBuffer) {
    notFoundBuffer = readFileSync("./assets/notfound.png");
  }
  return notFoundBuffer;
};

app.get("/icons/notfound", (_: Request, res: Response) => {
  res
    .set({
      "Cache-Control": MAX_AGE_1_YEAR,
      "CDN-Cache-Control": MAX_AGE_1_YEAR,
    })
    .type("image/png")
    .send(getNotFoundBuffer());
});
app.get("/icons/equities/:country/flag", handleEquityCountryFlagResize);
app.get("/icons/equities/:country/:ticker", handleEquityImageResize);
app.get("/icons/:category/:name", handleImageResize);

app.post("/fetch-and-store-tokens", adminRateLimiter, fetchAndStoreTokensHandler);

app.all("*", (_: Request, res: Response) => {
  res
    .status(404)
    .set({
      "Cache-Control": MAX_AGE_4_HOURS,
      "CDN-Cache-Control": MAX_AGE_4_HOURS,
    })
    .send("NOT FOUND");
});

app.use(sentryHandlers.errorHandler());

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    return next(err);
  }
  const status =
    typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: unknown }).status === "number"
      ? (err as { status: number }).status
      : 500;
  if (status === 400) {
    return res.status(400).type("text/plain").send("BAD REQUEST");
  }
  if (status === 413) {
    return res.status(413).type("text/plain").send("PAYLOAD TOO LARGE");
  }
  if (status === 415) {
    return res.status(415).type("text/plain").send("UNSUPPORTED MEDIA TYPE");
  }
  return res.status(500).type("text/plain").send("ERROR");
});

const PORT = process.env.PORT || 3000;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

export { app, adminRateLimiter };
