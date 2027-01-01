import { createServerFn } from "@tanstack/react-start";
import { prisma } from "../db";
import { databaseErrorReason } from "../server/database-error";

/** Active packages with their base price. The page still opens when the database does not answer. */
export const getPackages = createServerFn({ method: "GET" }).handler(async () => {
  try {
    return await prisma.servicePackage.findMany({
      where: { active: true },
      orderBy: { basePriceCents: "asc" },
      select: { id: true, slug: true, name: true, basePriceCents: true, durationMin: true },
    });
  } catch (error) {
    console.error("Service packages could not be loaded:", databaseErrorReason(error));
    return [];
  }
});
