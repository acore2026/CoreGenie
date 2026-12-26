CREATE TABLE "insight_notes" (
    "id" SERIAL PRIMARY KEY,
    "url" TEXT NOT NULL,
    "userId" INTEGER REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "section" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "insight_notes_url_createdAt_idx" ON "insight_notes"("url", "createdAt");

CREATE TABLE "insight_subscriptions" (
    "owner" TEXT PRIMARY KEY,
    "userId" INTEGER REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "enabled" BOOLEAN NOT NULL,
    "category" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "insight_subscriptions_userId_key" ON "insight_subscriptions"("userId");
