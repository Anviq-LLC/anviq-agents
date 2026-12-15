-- Additive nullable column: existing threads default to NULL (the bot's hosted computer).
ALTER TABLE "threads" ADD COLUMN "computerDeviceId" TEXT;
