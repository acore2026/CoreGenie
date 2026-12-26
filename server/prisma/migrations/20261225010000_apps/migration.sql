-- CreateTable
CREATE TABLE "apps" (
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "visibility" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "current" INTEGER NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "deployHash" TEXT,

    CONSTRAINT "apps_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "app_members" (
    "slug" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "app_members_pkey" PRIMARY KEY ("slug","userId")
);

-- CreateTable
CREATE TABLE "app_releases" (
    "slug" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "build" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_releases_pkey" PRIMARY KEY ("slug","version")
);

-- CreateTable
CREATE TABLE "app_data" (
    "slug" TEXT NOT NULL,
    "collection" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL,
    "updatedBy" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_data_pkey" PRIMARY KEY ("slug","collection","key")
);

-- CreateTable
CREATE TABLE "app_files" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "app_files_slug_idx" ON "app_files"("slug");

-- AddForeignKey
ALTER TABLE "app_members" ADD CONSTRAINT "app_members_slug_fkey" FOREIGN KEY ("slug") REFERENCES "apps"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_releases" ADD CONSTRAINT "app_releases_slug_fkey" FOREIGN KEY ("slug") REFERENCES "apps"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_data" ADD CONSTRAINT "app_data_slug_fkey" FOREIGN KEY ("slug") REFERENCES "apps"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_files" ADD CONSTRAINT "app_files_slug_fkey" FOREIGN KEY ("slug") REFERENCES "apps"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

