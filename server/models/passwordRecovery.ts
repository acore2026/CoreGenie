import { randomUUID as v4 } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import bcrypt from "bcryptjs";

const RecoveryCode = {
  tablename: "recovery_codes",
  writable: [],
  create: async function (userId: number, code: string) {
    try {
      const codeHash = await bcrypt.hash(code, 10);
      const recoveryCode = await prisma.recovery_codes.create({
        data: { user_id: userId, code_hash: codeHash },
      });
      return { recoveryCode, error: null };
    } catch (error) {
      console.error("FAILED TO CREATE RECOVERY CODE.", errorMessage(error));
      return { recoveryCode: null, error: errorMessage(error) };
    }
  },
  createMany: async function (
    data: Prisma.recovery_codesUncheckedCreateInput[]
  ) {
    try {
      const recoveryCodes = await prisma.$transaction(
        data.map((recoveryCode) =>
          prisma.recovery_codes.create({ data: recoveryCode })
        )
      );
      return { recoveryCodes, error: null };
    } catch (error) {
      console.error("FAILED TO CREATE RECOVERY CODES.", errorMessage(error));
      return { recoveryCodes: null, error: errorMessage(error) };
    }
  },
  findFirst: async function (clause: Prisma.recovery_codesWhereInput = {}) {
    try {
      const recoveryCode = await prisma.recovery_codes.findFirst({
        where: clause,
      });
      return recoveryCode;
    } catch (error) {
      console.error("FAILED TO FIND RECOVERY CODE.", errorMessage(error));
      return null;
    }
  },
  findMany: async function (clause: Prisma.recovery_codesWhereInput = {}) {
    try {
      const recoveryCodes = await prisma.recovery_codes.findMany({
        where: clause,
      });
      return recoveryCodes;
    } catch (error) {
      console.error("FAILED TO FIND RECOVERY CODES.", errorMessage(error));
      return null;
    }
  },
  deleteMany: async function (clause: Prisma.recovery_codesWhereInput = {}) {
    try {
      await prisma.recovery_codes.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error("FAILED TO DELETE RECOVERY CODES.", errorMessage(error));
      return false;
    }
  },
  hashesForUser: async function (userId: number | null = null) {
    if (!userId) return [];
    return ((await this.findMany({ user_id: userId })) ?? []).map(
      (recovery) => recovery.code_hash
    );
  },
};

const PasswordResetToken = {
  tablename: "password_reset_tokens",
  resetExpiryMs: 600_000, // 10 minutes in ms;
  writable: [],
  calcExpiry: function () {
    return new Date(Date.now() + this.resetExpiryMs);
  },
  create: async function (userId: number) {
    try {
      const passwordResetToken = await prisma.password_reset_tokens.create({
        data: { user_id: userId, token: v4(), expiresAt: this.calcExpiry() },
      });
      return { passwordResetToken, error: null };
    } catch (error) {
      console.error(
        "FAILED TO CREATE PASSWORD RESET TOKEN.",
        errorMessage(error)
      );
      return { passwordResetToken: null, error: errorMessage(error) };
    }
  },
  findUnique: async function (
    clause: Prisma.password_reset_tokensWhereUniqueInput
  ) {
    try {
      const passwordResetToken = await prisma.password_reset_tokens.findUnique({
        where: clause,
      });
      return passwordResetToken;
    } catch (error) {
      console.error(
        "FAILED TO FIND PASSWORD RESET TOKEN.",
        errorMessage(error)
      );
      return null;
    }
  },
  deleteMany: async function (
    clause: Prisma.password_reset_tokensWhereInput = {}
  ) {
    try {
      await prisma.password_reset_tokens.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error(
        "FAILED TO DELETE PASSWORD RESET TOKEN.",
        errorMessage(error)
      );
      return false;
    }
  },
};

export { RecoveryCode, PasswordResetToken };
