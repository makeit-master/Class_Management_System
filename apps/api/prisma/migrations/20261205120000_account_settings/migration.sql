CREATE TYPE "AccountLanguage" AS ENUM ('en', 'vi');
CREATE TYPE "AccountTheme" AS ENUM ('dark', 'light');

ALTER TABLE "User"
  ADD COLUMN "language" "AccountLanguage" NOT NULL DEFAULT 'en',
  ADD COLUMN "theme" "AccountTheme" NOT NULL DEFAULT 'dark',
  ADD COLUMN "authVersion" INTEGER NOT NULL DEFAULT 0;
