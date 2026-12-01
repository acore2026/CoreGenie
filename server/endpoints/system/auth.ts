import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import bcrypt from "bcryptjs";
import type { Request, Response, Router } from "express";
import { v4 } from "uuid";
import { updateENV } from "../../utils/helpers/updateENV.ts";
import {
  makeJWT,
  userFromSession,
  multiUserMode,
} from "../../utils/http/index.ts";
import { SystemSettings } from "../../models/systemSettings.ts";
import { User } from "../../models/user.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import { WorkspaceChats } from "../../models/workspaceChats.ts";
import {
  flexUserRoleValid,
  ROLES,
  isMultiUserSetup,
} from "../../utils/middleware/multiUserProtected.ts";
import { EventLogs } from "../../models/eventLogs.ts";
import {
  recoverAccount,
  resetPassword,
  generateRecoveryCodes,
} from "../../utils/PasswordRecovery/index.ts";
import { SlashCommandPresets } from "../../models/slashCommandsPresets.ts";
import { EncryptionManager } from "../../utils/EncryptionManager/index.ts";
import {
  simpleSSOEnabled,
  simpleSSOLoginDisabled,
  simpleSSOLoginDisabledMiddleware,
} from "../../utils/middleware/simpleSSOEnabled.ts";
import { publicRegistrationRateLimit } from "../../utils/middleware/publicRegistrationRateLimit.ts";
import { TemporaryAuthToken } from "../../models/temporaryAuthToken.ts";
import { AgentSkillWhitelist } from "../../models/agentSkillWhitelist.ts";
import { Memory } from "../../models/memory.ts";

function registerSystemAuthEndpoints(app: Router) {
  app.get(
    "/system/check-token",
    [validatedRequest],
    async (request: Request, response: Response) => {
      try {
        if (multiUserMode(response)) {
          const user = await userFromSession(request, response);
          if (!user || user.suspended) {
            response.sendStatus(403).end();
            return;
          }

          response.sendStatus(200).end();
          return;
        }

        response.sendStatus(200).end();
      } catch (e) {
        console.error((e as Error).message, e);
        response.sendStatus(500).end();
      }
    }
  );

  app.get(
    "/system/refresh-user",
    [validatedRequest],
    async (request: Request, response: Response) => {
      try {
        if (!multiUserMode(response))
          return response
            .status(200)
            .json({ success: true, user: null, message: null });

        const user = await userFromSession(request, response);
        if (!user)
          return response.status(200).json({
            success: false,
            user: null,
            message: "Session expired or invalid.",
          });

        if (user.suspended)
          return response.status(200).json({
            success: false,
            user: null,
            message: "User is suspended.",
          });

        return response.status(200).json({
          success: true,
          user: User.filterFields(user),
          message: null,
        });
      } catch (e) {
        return response.status(500).json({
          success: false,
          user: null,
          message: (e as Error).message,
        });
      }
    }
  );

  app.post(
    "/request-token",
    typedHandler(
      {
        body: z
          .object({
            username: z.string().optional(),
            password: z.string().optional(),
          })
          .default({}),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          if (await SystemSettings.isMultiUserMode()) {
            if (simpleSSOLoginDisabled()) {
              response.status(403).json({
                user: null,
                valid: false,
                token: null,
                message:
                  "[005] Login via credentials has been disabled by the administrator.",
              });
              return;
            }

            const { username, password } = parsedBody;
            const existingUser = await User._get({
              username: String(username),
            });

            if (!existingUser) {
              await EventLogs.logEvent(
                "failed_login_invalid_username",
                {
                  ip: request.ip || "Unknown IP",
                  username: username || "Unknown user",
                },
                null
              );
              response.status(200).json({
                user: null,
                valid: false,
                token: null,
                message: "[001] Invalid login credentials.",
              });
              return;
            }

            if (!bcrypt.compareSync(String(password), existingUser.password)) {
              await EventLogs.logEvent(
                "failed_login_invalid_password",
                {
                  ip: request.ip || "Unknown IP",
                  username: username || "Unknown user",
                },
                existingUser?.id
              );
              response.status(200).json({
                user: null,
                valid: false,
                token: null,
                message: "[002] Invalid login credentials.",
              });
              return;
            }

            if (existingUser.suspended) {
              await EventLogs.logEvent(
                "failed_login_account_suspended",
                {
                  ip: request.ip || "Unknown IP",
                  username: username || "Unknown user",
                },
                existingUser?.id
              );
              response.status(200).json({
                user: null,
                valid: false,
                token: null,
                message: "[004] Account suspended by admin.",
              });
              return;
            }

            await EventLogs.logEvent(
              "login_event",
              {
                ip: request.ip || "Unknown IP",
                username: existingUser.username || "Unknown user",
              },
              existingUser?.id
            );

            const sessionToken = makeJWT(
              { id: existingUser.id, username: existingUser.username },
              process.env.JWT_EXPIRY
            );
            if (!existingUser.seen_recovery_codes) {
              const plainTextCodes = await generateRecoveryCodes(
                existingUser.id
              );
              response.status(200).json({
                valid: true,
                user: User.filterFields(existingUser),
                token: sessionToken,
                message: null,
                recoveryCodes: plainTextCodes,
              });
              return;
            }

            response.status(200).json({
              valid: true,
              user: User.filterFields(existingUser),
              token: sessionToken,
              message: null,
            });
            return;
          } else {
            const { password } = parsedBody;
            if (
              !password ||
              !process.env.AUTH_TOKEN ||
              !bcrypt.compareSync(
                password,
                bcrypt.hashSync(process.env.AUTH_TOKEN, 10)
              )
            ) {
              await EventLogs.logEvent("failed_login_invalid_password", {
                ip: request.ip || "Unknown IP",
                multiUserMode: false,
              });
              response.status(401).json({
                valid: false,
                token: null,
                message: "[003] Invalid password provided",
              });
              return;
            }

            await EventLogs.logEvent("login_event", {
              ip: request.ip || "Unknown IP",
              multiUserMode: false,
            });
            response.status(200).json({
              valid: true,
              token: makeJWT(
                { p: new EncryptionManager().encrypt(password) },
                process.env.JWT_EXPIRY
              ),
              message: null,
            });
          }
        } catch (e) {
          console.error((e as Error).message, e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.get(
    "/system/public-registration",
    async (_: Request, response: Response) => {
      try {
        const enabled =
          !simpleSSOLoginDisabled() &&
          (await SystemSettings.publicRegistrationEnabled());
        response.status(200).json({ enabled });
      } catch (e) {
        console.error((e as Error).message, e);
        response.status(200).json({ enabled: false });
      }
    }
  );

  app.post(
    "/system/register",
    [simpleSSOLoginDisabledMiddleware, publicRegistrationRateLimit],
    typedHandler(
      {
        body: z.object({
          username: z.string(),
          password: z.string(),
          confirmPassword: z.string(),
        }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          if (!(await SystemSettings.publicRegistrationEnabled())) {
            response.status(403).json({
              success: false,
              error: "Public registration is disabled.",
            });
            return;
          }

          const { username, password, confirmPassword } = parsedBody;
          if (String(password || "") !== String(confirmPassword || "")) {
            response.status(400).json({
              success: false,
              error: "Passwords do not match.",
            });
            return;
          }

          const { user, error } = await User.create({
            username,
            password,
            role: ROLES.default,
          });
          if (!user) {
            response.status(400).json({ success: false, error });
            return;
          }

          await EventLogs.logEvent(
            "public_user_registered",
            {
              ip: request.ip || "Unknown IP",
              username: user.username,
            },
            user.id
          );
          response.status(201).json({ success: true, error: null });
        } catch (e) {
          console.error((e as Error).message, e);
          response.status(500).json({
            success: false,
            error: "Registration failed. Please try again.",
          });
        }
      }
    )
  );

  app.post(
    "/system/public-registration",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      { body: z.object({ enabled: z.boolean() }) },
      async ({ body: parsedBody }, response) => {
        try {
          if (!multiUserMode(response)) {
            response.status(400).json({
              success: false,
              error: "Multi-user mode must be enabled.",
            });
            return;
          }

          const { enabled } = parsedBody;
          const registrationEnabled =
            enabled === true || String(enabled) === "true";
          const { success, error } = await SystemSettings.updateSettings({
            public_registration_enabled: registrationEnabled,
          });
          await EventLogs.logEvent(
            "public_registration_updated",
            { enabled: registrationEnabled },
            response.locals?.user?.id
          );
          response.status(success ? 200 : 500).json({ success, error });
        } catch (e) {
          console.error((e as Error).message, e);
          response
            .status(500)
            .json({ success: false, error: (e as Error).message });
        }
      }
    )
  );

  app.get(
    "/request-token/sso/simple",
    [simpleSSOEnabled],
    async (request: Request, response: Response) => {
      const { token: tempAuthToken } = request.query;
      const { sessionToken, token, error } = await TemporaryAuthToken.validate(
        typeof tempAuthToken === "string" ? tempAuthToken : undefined
      );

      if (error || !token) {
        await EventLogs.logEvent("failed_login_invalid_temporary_auth_token", {
          ip: request.ip || "Unknown IP",
          multiUserMode: true,
        });
        return response.status(401).json({
          valid: false,
          token: null,
          message: `[001] An error occurred while validating the token: ${error}`,
        });
      }

      await EventLogs.logEvent(
        "login_event",
        {
          ip: request.ip || "Unknown IP",
          username: token.user.username || "Unknown user",
        },
        token.user.id
      );

      response.status(200).json({
        valid: true,
        user: User.filterFields(token.user),
        token: sessionToken,
        message: null,
      });
    }
  );

  app.post(
    "/system/recover-account",
    [isMultiUserSetup],
    typedHandler(
      {
        body: z.object({
          username: z.string(),
          recoveryCodes: z.array(z.string()),
        }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { username, recoveryCodes } = parsedBody;
          const { success, resetToken, error } = await recoverAccount(
            username,
            recoveryCodes
          );

          if (success) {
            response.status(200).json({ success, resetToken });
          } else {
            response.status(400).json({ success, message: error });
          }
        } catch (error) {
          console.error("Error recovering account:", error);
          response
            .status(500)
            .json({ success: false, message: "Internal server error" });
        }
      }
    )
  );

  app.post(
    "/system/reset-password",
    [isMultiUserSetup],
    typedHandler(
      {
        body: z.object({
          token: z.string(),
          newPassword: z.string(),
          confirmPassword: z.string(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { token, newPassword, confirmPassword } = parsedBody;
          const { success, message } = await resetPassword(
            token,
            newPassword,
            confirmPassword
          );

          if (success) {
            response.status(200).json({ success, message });
          } else {
            response.status(400).json({ success, error: message });
          }
        } catch (error) {
          console.error("Error resetting password:", error);
          response
            .status(500)
            .json({ success: false, message: (error as Error).message });
        }
      }
    )
  );

  app.post(
    "/system/update-password",
    [validatedRequest],
    typedHandler(
      {
        body: z.object({
          usePassword: z.boolean(),
          newPassword: z.string().nullish(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          if (multiUserMode(response)) {
            response.sendStatus(401).end();
            return;
          }

          let error = null;
          const { usePassword, newPassword } = parsedBody;
          if (!usePassword) {
            process.env.AUTH_TOKEN = "";
            process.env.JWT_SECRET = "";
          } else {
            if (!newPassword)
              return response
                .status(400)
                .json({ success: false, error: "Password is required." });
            const updated = await updateENV(
              {
                AuthToken: newPassword,
                JWTSecret: v4(),
              },
              true
            );
            error = updated?.error;
          }
          response.status(200).json({ success: !error, error });
        } catch (e) {
          console.error((e as Error).message, e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/system/enable-multi-user",
    [validatedRequest],
    typedHandler(
      { body: z.object({ username: z.string(), password: z.string() }) },
      async ({ body: parsedBody }, response) => {
        try {
          if (response.locals.multiUserMode) {
            response.status(200).json({
              success: false,
              error: "Multi-user mode is already enabled.",
            });
            return;
          }

          const { username, password } = parsedBody;
          const { user, error } = await User.create({
            username,
            password,
            role: ROLES.admin,
          });

          if (error || !user) {
            response.status(400).json({
              success: false,
              error: error || "Failed to enable multi-user mode.",
            });
            return;
          }

          await SystemSettings._updateSettings({
            multi_user_mode: true,
          });
          await Memory.migrateToMultiUser(user.id);
          await WorkspaceChats.migrateToMultiUser(user.id);
          await SlashCommandPresets.migrateToMultiUser();
          await AgentSkillWhitelist.clearSingleUserWhitelist();
          await updateENV(
            {
              JWTSecret: process.env.JWT_SECRET || v4(),
            },
            true
          );
          await EventLogs.logEvent("multi_user_mode_enabled", {}, user?.id);
          response.status(200).json({ success: !!user, error });
        } catch (e) {
          await User.delete({});
          await SystemSettings._updateSettings({
            multi_user_mode: false,
          });

          console.error((e as Error).message, e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.get("/system/multi-user-mode", async (_: Request, response: Response) => {
    try {
      const isMultiUser = await SystemSettings.isMultiUserMode();
      response.status(200).json({ multiUserMode: isMultiUser });
    } catch (e) {
      console.error((e as Error).message, e);
      response.sendStatus(500).end();
    }
  });

  app.post(
    "/system/user",
    [validatedRequest],
    typedHandler(
      {
        body: z.object({
          username: z.string().optional(),
          password: z.string().optional(),
          bio: z.string().optional(),
          systemPrompt: z.string().optional(),
        }),
      },
      async ({ raw: request, body: parsedBody }, response) => {
        try {
          const sessionUser = await userFromSession(request, response);
          const { username, password, bio, systemPrompt } = parsedBody;
          if (!sessionUser) return response.sendStatus(401);
          const id = Number(sessionUser.id);

          if (!id) {
            response
              .status(400)
              .json({ success: false, error: "Invalid user ID" });
            return;
          }

          const updates: Record<string, string> = {};
          if (username !== undefined && username !== sessionUser.username)
            updates.username = User.validations.username(String(username));
          if (password) updates.password = String(password);
          if (bio !== undefined) updates.bio = String(bio);
          if (systemPrompt !== undefined)
            updates.systemPrompt = String(systemPrompt);

          if (Object.keys(updates).length === 0) {
            response
              .status(400)
              .json({ success: false, error: "No updates provided" });
            return;
          }

          const { success, error } = await User.update(id, updates);
          response.status(200).json({ success, error });
        } catch (e) {
          console.error(e);
          response.status(500).json({
            success: false,
            error: (e as Error).message || "Internal server error",
          });
        }
      }
    )
  );
}

export { registerSystemAuthEndpoints };
