interface AppUser {
  id: number;
  name: string;
  role: "owner" | "editor" | "viewer";
}
interface AppFile {
  id: string;
  name: string;
  size: number;
  url: string;
}
type AppRow<T> = T & {
  id: string;
  version: number;
  updatedAt: string;
  updatedBy: number;
};
declare const cg: {
  llm: {
    chat(
      input:
        string | { role: "system" | "user" | "assistant"; content: string }[]
    ): Promise<string>;
  };
  user(): Promise<AppUser>;
  members(): Promise<AppUser[]>;
  data: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(
      key: string,
      value: unknown,
      version?: number
    ): Promise<{ version: number }>;
    remove(key: string, version?: number): Promise<boolean>;
    list<T = Record<string, unknown>>(collection: string): Promise<AppRow<T>[]>;
    add<T extends object>(collection: string, value: T): Promise<AppRow<T>>;
    update<T extends object>(
      collection: string,
      id: string,
      value: Partial<T>,
      version: number
    ): Promise<AppRow<T>>;
    delete(collection: string, id: string, version: number): Promise<boolean>;
  };
  files: {
    upload(file: File): Promise<AppFile>;
    list(): Promise<AppFile[]>;
    delete(id: string): Promise<boolean>;
  };
  watch(
    collection: string,
    callback: (event: { collection: string; revision: number }) => unknown
  ): () => void;
};
