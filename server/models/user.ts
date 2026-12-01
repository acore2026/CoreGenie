import { Prisma, type users } from "@prisma/client";
import bcrypt from "bcryptjs";
import prisma from "../utils/prisma/index.js";
import { EventLogs } from "./eventLogs.ts";
import { checkPasswordComplexity } from "./user/passwordPolicy.ts";
import { errorMessage } from "../utils/errors/message.ts";

type CreateAccount = {
  username: string;
  password: string;
  role?: string;
  dailyMessageLimit?: number | null;
  bio?: string;
};
function filterFields<T extends Partial<users>>(
  user: T
): Omit<T, "password" | "web_push_subscription_config" | "oauthSubject"> & {
  authProvider: string;
};
function filterFields(): { authProvider: string };
function filterFields(user: Partial<users> = {}) {
  const {
    password: _password,
    web_push_subscription_config: _web_push_subscription_config,
    oauthSubject: _oauthSubject,
    ...rest
  } = user;
  return { ...rest, authProvider: _oauthSubject ? "idaas" : "local" };
}

const User = {
  usernameRegex: new RegExp(/^[a-z][a-z0-9._@-]*$/),
  writable: [
    // Used for generic updates so we can validate keys in request body
    "username",
    "password",
    "pfpFilename",
    "role",
    "suspended",
    "dailyMessageLimit",
    "bio",
    "systemPrompt",
  ],
  validations: {
    /**
     * Unix-style username regex:
     * - Must start with a lowercase letter
     * - Can contain lowercase letters, digits, underscores, hyphens, @ signs, and periods
     * - 2-64 characters long
     */
    username: (newValue: unknown = "") => {
      const username = String(newValue);
      if (username.length > 64)
        throw new Error("Username cannot be longer than 64 characters");
      if (username.length < 2)
        throw new Error("Username must be at least 2 characters");
      if (!User.usernameRegex.test(username))
        throw new Error(
          "Username must start with a lowercase letter and only contain lowercase letters, numbers, underscores, hyphens, and periods"
        );
      return username;
    },
    role: (role = "default") => {
      const VALID_ROLES = ["default", "admin", "manager"];
      if (!VALID_ROLES.includes(role)) {
        throw new Error(
          `Invalid role. Allowed roles are: ${VALID_ROLES.join(", ")}`
        );
      }
      return String(role);
    },
    dailyMessageLimit: (dailyMessageLimit: unknown = null) => {
      if (dailyMessageLimit === null) return null;
      const limit = Number(dailyMessageLimit);
      if (isNaN(limit) || limit < 1) {
        throw new Error(
          "Daily message limit must be null or a number greater than or equal to 1"
        );
      }
      return limit;
    },
    bio: (bio = "") => {
      if (!bio || typeof bio !== "string") return "";
      if (bio.length > 1000)
        throw new Error("Bio cannot be longer than 1,000 characters");
      return String(bio);
    },
    systemPrompt: (systemPrompt = "") => {
      if (typeof systemPrompt !== "string") return "";
      if (systemPrompt.length > 40_000)
        throw new Error("User system prompt cannot exceed 40,000 characters");
      return systemPrompt.trim();
    },
  },
  // validations for the above writable fields.
  castColumnValue: function (key: string, value: unknown) {
    switch (key) {
      case "suspended":
        return Number(Boolean(value));
      case "dailyMessageLimit":
        return value === null ? null : Number(value);
      default:
        return String(value);
    }
  },

  filterFields,
  _identifyErrorAndFormatMessage: function (error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      // P2002 is the unique constraint violation error code
      if (error.code === "P2002") {
        const target = error.meta?.target;
        return `A user with that ${Array.isArray(target) ? target.join(", ") : String(target)} already exists`;
      }
    }
    return errorMessage(error);
  },

  create: async function ({
    username,
    password,
    role = "default",
    dailyMessageLimit = null,
    bio = "",
  }: CreateAccount) {
    const passwordCheck = this.checkPasswordComplexity(password);
    if (!passwordCheck.checkedOK) {
      return { user: null, error: passwordCheck.error };
    }

    try {
      // Validate username format (validation function handles all checks)
      const validatedUsername = this.validations.username(username);

      const hashedPassword = bcrypt.hashSync(password, 10);
      const user = await prisma.users.create({
        data: {
          username: validatedUsername,
          password: hashedPassword,
          role: this.validations.role(role),
          bio: this.validations.bio(bio),
          dailyMessageLimit:
            this.validations.dailyMessageLimit(dailyMessageLimit),
        },
      });
      return { user: this.filterFields(user), error: null };
    } catch (error) {
      console.error("FAILED TO CREATE USER.", errorMessage(error));
      return { user: null, error: this._identifyErrorAndFormatMessage(error) };
    }
  },
  // Log the changes to a user object, but omit sensitive fields
  // that are not meant to be logged.
  loggedChanges: function (
    updates: Record<string, unknown>,
    prev: Record<string, unknown> = {}
  ) {
    const changes: Record<string, string> = {};
    const sensitiveFields = ["password"];

    Object.keys(updates).forEach((key) => {
      if (!sensitiveFields.includes(key) && updates[key] !== prev[key]) {
        changes[key] = `${prev[key]} => ${updates[key]}`;
      }
    });

    return changes;
  },

  update: async function (
    userId: string | number,
    updates: Record<string, unknown> = {}
  ) {
    try {
      if (!userId) throw new Error("No user id provided for update");
      const currentUser = await prisma.users.findUnique({
        where: { id: parseInt(String(userId)) },
      });
      if (!currentUser) return { success: false, error: "User not found" };
      if (
        currentUser.oauthSubject &&
        (updates.password ||
          (updates.username && updates.username !== currentUser.username))
      )
        return { success: false, error: "姓名和账号由华为统一登录管理。" };

      // We previously had more lenient username validation, but now with more strict validation
      // we dont want to break existing users by changing non-username fields.
      // If they are not explictly changing the username, do not attempt to validate it.
      if (updates.hasOwnProperty("username")) {
        if (updates.username === currentUser.username) delete updates.username;
      }

      // Removes non-writable fields for generic updates
      // and force-casts to the proper type;
      for (const [key, value] of Object.entries(updates)) {
        if (!this.writable.includes(key)) {
          delete updates[key];
          continue;
        }
        switch (key) {
          case "username":
            updates[key] = this.validations.username(String(value));
            break;
          case "role":
            updates[key] = this.validations.role(String(value));
            break;
          case "bio":
            updates[key] = this.validations.bio(String(value));
            break;
          case "systemPrompt":
            updates[key] = this.validations.systemPrompt(String(value));
            break;
          case "dailyMessageLimit":
            updates[key] = this.validations.dailyMessageLimit(
              this.castColumnValue(key, value)
            );
            break;
          default:
            updates[key] = this.castColumnValue(key, value);
        }
      }

      if (Object.keys(updates).length === 0)
        return { success: false, error: "No valid updates applied." };

      // Handle password specific updates
      if (updates.hasOwnProperty("password")) {
        const passwordCheck = this.checkPasswordComplexity(updates.password);
        if (!passwordCheck.checkedOK) {
          return { success: false, error: passwordCheck.error };
        }
        updates.password = bcrypt.hashSync(String(updates.password), 10);
      }

      const user = await prisma.users.update({
        where: { id: parseInt(String(userId)) },
        data: updates,
      });

      await EventLogs.logEvent(
        "user_updated",
        {
          username: user.username,
          changes: this.loggedChanges(updates, currentUser),
        },
        userId
      );
      return { success: true, error: null };
    } catch (error) {
      console.error("FAILED TO UPDATE USER.", errorMessage(error));
      return {
        success: false,
        error: this._identifyErrorAndFormatMessage(error),
      };
    }
  },

  /**
   * Explicit direct update of user object.
   * Only use this method when directly setting a key value
   * that takes no user input for the keys being modified.
   * @param {number} id - The id of the user to update.
   * @param {Object} data - The data to update the user with.
   * @returns {Promise<Object>} The updated user object.
   */
  _update: async function (
    id: number | null = null,
    data: Prisma.usersUncheckedUpdateInput = {}
  ) {
    if (!id) throw new Error("No user id provided for update");

    try {
      const user = await prisma.users.update({
        where: { id },
        data,
      });
      return { user, message: null };
    } catch (error) {
      console.error(errorMessage(error));
      return { user: null, message: errorMessage(error) };
    }
  },

  /**
   * Get all users that match the given clause without filtering the fields.
   * Internal use only - do not use this method for user-input flows
   * @param {Object} clause - The clause to filter the users by.
   * @param {number|null} limit - The maximum number of users to return.
   * @returns {Promise<Array<User>>} The users that match the given clause.
   */
  _where: async function (
    clause: Prisma.usersWhereInput = {},
    limit: number | null = null
  ) {
    try {
      const users = await prisma.users.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
      });
      return users;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  /**
   * Returns a user object based on the clause provided.
   * @param {Object} clause - The clause to use to find the user.
   * @returns {Promise<import("@prisma/client").users|null>} The user object or null if not found.
   */
  get: async function (clause: Prisma.usersWhereInput = {}) {
    try {
      const user = await prisma.users.findFirst({ where: clause });
      return user ? this.filterFields({ ...user }) : null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },
  // Returns user object with all fields
  _get: async function (clause: Prisma.usersWhereInput = {}) {
    try {
      const user = await prisma.users.findFirst({ where: clause });
      return user ? { ...user } : null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  count: async function (clause: Prisma.usersWhereInput = {}) {
    try {
      const count = await prisma.users.count({ where: clause });
      return count;
    } catch (error) {
      console.error(errorMessage(error));
      return 0;
    }
  },

  delete: async function (clause: Prisma.usersWhereInput = {}) {
    try {
      await prisma.users.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  where: async function (
    clause: Prisma.usersWhereInput = {},
    limit: number | null = null
  ) {
    try {
      const users = await prisma.users.findMany({
        where: clause,
        ...(limit !== null ? { take: limit } : {}),
      });
      return users.map((usr) => this.filterFields(usr));
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  checkPasswordComplexity,

  /**
   * Check if a user can send a chat based on their daily message limit.
   * This limit is system wide and not per workspace and only applies to
   * multi-user mode AND non-admin users.
   * @param {User} user The user object record.
   * @returns {Promise<boolean>} True if the user can send a chat, false otherwise.
   */
  canSendChat: async function (
    user: Pick<users, "id" | "dailyMessageLimit" | "role"> | null
  ) {
    if (!user || user.dailyMessageLimit === null || user.role === "admin")
      return true;

    const { WorkspaceChats } = await import("./workspaceChats.ts");
    const currentChatCount = await WorkspaceChats.count({
      user_id: user.id,
      createdAt: {
        gte: new Date(Date.now() - 24 * 60 * 60 * 1000), // 24 hours
      },
    });

    return currentChatCount < user.dailyMessageLimit;
  },
};

export { User };
