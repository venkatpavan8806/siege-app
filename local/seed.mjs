// local/seed.mjs — creates the local login users if they don't exist yet.
// Only run by local/start.mjs, against the project-local database.
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const users = [
  { email: "tryitout@example.com", password: "tryitout", role: "ANALYST" },
  { email: "admin@example.com", password: process.env.SEED_ADMIN_PASSWORD, role: "ADMIN" },
];

try {
  for (const { email, password, role } of users) {
    if (!password) {
      console.log(`Skipped ${email}: SEED_ADMIN_PASSWORD is not set`);
      continue;
    }
    if (await prisma.user.findUnique({ where: { email } })) continue;
    await prisma.user.create({
      data: { email, role, passwordHash: await bcrypt.hash(password, 12) },
    });
    console.log(`Created ${role} user ${email}`);
  }
} finally {
  await prisma.$disconnect();
}
