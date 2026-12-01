import { errorMessage } from "../utils/errors/message.ts";
import { createCatalog } from "../utils/globalReferenceCatalog.ts";
import prisma from "../utils/prisma/index.ts";
import { log, conclude } from "./helpers/index.ts";

(async () => {
  try {
    const result = await createCatalog().sync();
    log(`3GPP shared catalog: ${JSON.stringify(result)}`);
  } catch (error) {
    log(`3GPP catalog sync will retry: ${errorMessage(error)}`);
  } finally {
    await prisma.$disconnect();
    conclude();
  }
})();
