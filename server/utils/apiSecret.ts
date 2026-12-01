import keyModule from "uuid-apikey";

const keys = keyModule.default ?? keyModule;

export function createApiSecret() {
  return keys.create().apiKey;
}
