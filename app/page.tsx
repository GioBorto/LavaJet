import { databaseErrorReason } from "../lib/database-error";
import { prisma } from "../lib/prisma";
import CheckoutClient, { type CheckoutPackage } from "./checkout-client";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let packages: CheckoutPackage[] = [];
  try {
    packages = await prisma.servicePackage.findMany({
      where: { active: true },
      orderBy: { basePriceCents: "asc" },
      select: { id: true, slug: true, name: true, basePriceCents: true, durationMin: true },
    });
  } catch (error) {
    console.error("Active service packages could not be loaded:", databaseErrorReason(error));
  }

  return <CheckoutClient packages={packages} />;
}
