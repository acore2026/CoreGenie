import { z } from "zod";

// Read the deployment settings at validation time, as the account endpoints do.
function passwordPolicy(env: NodeJS.ProcessEnv) {
  const min = Number(env.PASSWORDMINCHAR || 8);
  const max = Number(env.PASSWORDMAXCHAR || 250);
  const requirements = [
    {
      pattern: /[a-z]/g,
      minimum: Number(env.PASSWORDLOWERCASE || 0),
      unit: "lower-cased letter",
    },
    {
      pattern: /[A-Z]/g,
      minimum: Number(env.PASSWORDUPPERCASE || 0),
      unit: "upper-cased letter",
    },
    {
      pattern: /[0-9]/g,
      minimum: Number(env.PASSWORDNUMERIC || 0),
      unit: "number",
    },
    {
      pattern: /[^a-zA-Z0-9]/g,
      minimum: Number(env.PASSWORDSYMBOL || 0),
      unit: "symbol",
    },
  ].filter(({ minimum }) => minimum > 0);
  const required = Math.min(
    requirements.length,
    Math.max(1, Number(env.PASSWORDREQUIREMENTS ?? requirements.length))
  );

  return z
    .string({ error: '"value" must be a string' })
    .superRefine((value, ctx) => {
      const reject = (message: string) =>
        ctx.addIssue({ code: "custom", message });
      if (!value.length) {
        reject('"value" is not allowed to be empty');
        return;
      }
      if (!(value.length >= min))
        reject(`password should be at least ${min} characters long`);
      if (!(value.length <= max))
        reject(`password should not be longer than ${max} characters`);
      const missing = requirements.filter(
        ({ pattern, minimum }) => (value.match(pattern)?.length ?? 0) < minimum
      );
      if (requirements.length - missing.length >= required) return;
      for (const { minimum, unit } of missing)
        reject(`password should contain at least ${minimum} ${unit}s`);
      if (required < requirements.length)
        reject(
          `password must meet at least ${env.PASSWORDREQUIREMENTS} of the complexity requirements`
        );
    });
}

export function checkPasswordComplexity(password: unknown = "") {
  const result = passwordPolicy(process.env).safeParse(password);
  return result.success
    ? { checkedOK: true, error: "No error." }
    : {
        checkedOK: false,
        error: result.error.issues.map(({ message }) => message).join(", "),
      };
}
