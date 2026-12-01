declare module "uuid" {
  export function v4(): string;
}

declare module "file-saver" {
  export function saveAs(data: Blob | string, filename?: string): void;
}

declare module "lodash.debounce" {
  export default function debounce<Args extends unknown[], Result>(
    func: (...args: Args) => Result,
    wait?: number
  ): ((...args: Args) => Result | undefined) & {
    cancel: () => void;
    flush: () => Result | undefined;
  };
}

declare module "js-levenshtein" {
  export default function distance(left: string, right: string): number;
}
