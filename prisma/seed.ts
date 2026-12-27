import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const packages = [
  { slug: "essenziale", name: "Essenziale", basePriceCents: 5_900, durationMin: 60 },
  { slug: "completa", name: "Completa", basePriceCents: 9_900, durationMin: 90 },
  { slug: "dettagliamento", name: "Dettagliamento", basePriceCents: 14_900, durationMin: 150 },
] as const;

async function main(): Promise<void> {
  for (const servicePackage of packages) {
    await prisma.servicePackage.upsert({
      where: { slug: servicePackage.slug },
      create: { ...servicePackage, active: true },
      update: {
        name: servicePackage.name,
        basePriceCents: servicePackage.basePriceCents,
        durationMin: servicePackage.durationMin,
        active: true,
      },
    });
  }

  const customer = await prisma.customer.upsert({
    where: { email: "lavajet-seed@example.invalid" },
    create: {
      name: "Cliente di esempio",
      email: "lavajet-seed@example.invalid",
      phone: null,
    },
    update: { name: "Cliente di esempio" },
  });

  await prisma.vehicle.upsert({
    where: { plate: "LJ-SEED-001" },
    create: {
      customerId: customer.id,
      plate: "LJ-SEED-001",
      make: "Esempio",
      model: "Veicolo",
      year: null,
      vehicleType: "MEDIUM",
      notes: "Record sintetico creato dal seed locale.",
    },
    update: { customerId: customer.id, make: "Esempio", model: "Veicolo" },
  });
}

main()
  .catch((error: unknown) => {
    console.error("Prisma seed failed", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
