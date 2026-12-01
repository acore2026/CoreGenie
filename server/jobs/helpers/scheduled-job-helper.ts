import { errorMessage } from "../../utils/errors/message.ts";
import type { scheduled_jobs } from "@prisma/client";
import { stripThinkingFromText } from "../../utils/helpers/index.ts";

/**
 * Maximum time in milliseconds a scheduled job can run before being terminated.
 * @type {number}
 */
const SCHEDULED_JOB_TIMEOUT_MS =
  Number(process.env.SCHEDULED_JOB_TIMEOUT_MS) || 25 * 60 * 1000;

function truncateNotificationBody(bodyText = "") {
  if (!bodyText) return "Job completed";
  if (bodyText.length <= 100) return bodyText;
  return bodyText.slice(0, 100) + (bodyText.length > 100 ? "..." : "");
}

/**
 * Send a web push notification to the primary user.
 * @param {object} job - The scheduled job object.
 * @param {string} runId - The ID of the scheduled job run.
 * @param {string} textResponse - The text response from the agent.
 * @param {function} logFn - The function to log the error.
 * @returns {Promise<void>}
 */
async function sendWebPushNotification(
  job: scheduled_jobs,
  runId: number,
  textResponse: string,
  logFn: (message: string) => void
) {
  try {
    const { pushNotificationService } =
      await import("../../utils/PushNotifications/index.ts");
    await pushNotificationService.loadSubscriptions();

    // Strip thinking tags from the text response and then truncate to 100 characters
    // if the response is longer than 100 characters.
    let notificationBody = stripThinkingFromText(textResponse);
    notificationBody = truncateNotificationBody(notificationBody);
    const { SystemSettings } = await import("../../models/systemSettings.ts");
    const { Workspace } = await import("../../models/workspace.ts");
    const multiUserMode = await SystemSettings.isMultiUserMode();
    const workspace = job.workspace_id
      ? await Workspace.get({ id: job.workspace_id })
      : null;
    const onClickUrl = workspace
      ? `/workspace/${workspace.slug}/jobs/${job.id}/runs/${runId}`
      : `/settings/scheduled-jobs/${job.id}/runs/${runId}`;
    await pushNotificationService.sendNotification({
      to: multiUserMode ? job.created_by || "primary" : "primary",
      payload: {
        title: `${job.name} completed`,
        body: notificationBody,
        data: {
          onClickUrl,
        },
      },
    });
  } catch (pushError) {
    logFn(`Failed to send push notification: ${errorMessage(pushError)}`);
  }
}

export { sendWebPushNotification, SCHEDULED_JOB_TIMEOUT_MS };
