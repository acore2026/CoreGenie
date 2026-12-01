import type { Response } from "express";
import { errorMessage } from "../errors/message.ts";

interface MetaTag {
  tag: "title" | "link" | "meta";
  props: Record<string, string> | null;
  content?: string | null;
}

// Cache page metadata until updated settings explicitly invalidate it.
const DEFAULT_PRODUCT_NAME = "CoreGenie";
const DEFAULT_META_TITLE = "CoreGenie | 智能 Agent 工作台";
const DEFAULT_FAVICON = "/coregenie-mark.svg";

export class MetaGenerator {
  name = "MetaGenerator";

  static _instance: MetaGenerator | null = null;

  #customConfig: MetaTag[] | null = null;

  #defaultManifest = {
    name: DEFAULT_PRODUCT_NAME,
    short_name: DEFAULT_PRODUCT_NAME,
    display: "standalone",
    orientation: "portrait",
    start_url: "/",
    icons: [
      {
        src: DEFAULT_FAVICON,
        type: "image/svg+xml",
        sizes: "any",
      },
    ],
  };

  constructor() {
    if (MetaGenerator._instance) return MetaGenerator._instance;
    MetaGenerator._instance = this;
  }

  #log(text: string, ...args: unknown[]) {
    console.log(`\x1b[36m[${this.name}]\x1b[0m ${text}`, ...args);
  }

  #defaultMeta(): MetaTag[] {
    return [
      {
        tag: "link",
        props: { type: "image/svg+xml", href: DEFAULT_FAVICON },
        content: null,
      },
      {
        tag: "title",
        props: null,
        content: DEFAULT_META_TITLE,
      },

      {
        tag: "meta",
        props: {
          name: "title",
          content: DEFAULT_META_TITLE,
        },
      },
      {
        tag: "meta",
        props: {
          description: "title",
          content: DEFAULT_META_TITLE,
        },
      },

      // <!-- Facebook -->
      { tag: "meta", props: { property: "og:type", content: "website" } },
      {
        tag: "meta",
        props: {
          property: "og:title",
          content: DEFAULT_META_TITLE,
        },
      },
      {
        tag: "meta",
        props: {
          property: "og:description",
          content: DEFAULT_META_TITLE,
        },
      },

      // <!-- Twitter -->
      {
        tag: "meta",
        props: { property: "twitter:card", content: "summary_large_image" },
      },
      {
        tag: "meta",
        props: {
          property: "twitter:title",
          content: DEFAULT_META_TITLE,
        },
      },
      {
        tag: "meta",
        props: {
          property: "twitter:description",
          content: DEFAULT_META_TITLE,
        },
      },

      { tag: "link", props: { rel: "icon", href: DEFAULT_FAVICON } },
      {
        tag: "link",
        props: { rel: "apple-touch-icon", href: DEFAULT_FAVICON },
      },

      // PWA specific tags
      {
        tag: "meta",
        props: { name: "mobile-web-app-capable", content: "yes" },
      },
      {
        tag: "meta",
        props: { name: "apple-mobile-web-app-capable", content: "yes" },
      },
      {
        tag: "meta",
        props: {
          name: "apple-mobile-web-app-status-bar-style",
          content: "black-translucent",
        },
      },
      { tag: "link", props: { rel: "manifest", href: "/manifest.json" } },
    ];
  }

  /**
   * Assembles Meta tags as one large string
   * @param {MetaTagDefinition[]} tagArray
   * @returns {string}
   */
  #assembleMeta(tags: MetaTag[]) {
    const output = [];
    for (const tag of tags) {
      let htmlString;
      htmlString = `<${tag.tag} `;

      if (tag.props !== null) {
        for (const [key, value] of Object.entries(tag.props))
          htmlString += `${key}="${value}" `;
      }

      if (tag.content) {
        htmlString += `>${tag.content}</${tag.tag}>`;
      } else {
        htmlString += `>`;
      }
      output.push(htmlString);
    }
    return output.join("\n");
  }

  #validUrl(faviconUrl: string | null = null) {
    if (faviconUrl === null) return DEFAULT_FAVICON;
    try {
      const url = new URL(faviconUrl);
      return url.toString();
    } catch {
      return DEFAULT_FAVICON;
    }
  }

  async #fetchConfig() {
    this.#log(`fetching custom meta tag settings...`);
    const { SystemSettings } = await import("../../models/systemSettings.ts");
    const customTitle = await SystemSettings.getValueOrFallback(
      { label: "meta_page_title" },
      null
    );
    const faviconURL = await SystemSettings.getValueOrFallback(
      { label: "meta_page_favicon" },
      null
    );

    // If nothing defined - assume defaults.
    if (customTitle === null && faviconURL === null) {
      this.#customConfig = this.#defaultMeta();
    } else {
      // When custom settings exist, include all default meta tags but override specific ones
      this.#customConfig = this.#defaultMeta().map((tag): MetaTag => {
        // Override favicon link
        if (tag.tag === "link" && tag.props?.rel === "icon") {
          return {
            tag: "link",
            props: { rel: "icon", href: this.#validUrl(faviconURL) },
          };
        }
        // Override page title
        if (tag.tag === "title") {
          return {
            tag: "title",
            props: null,
            content: customTitle ?? DEFAULT_META_TITLE,
          };
        }
        // Override meta title
        if (tag.tag === "meta" && tag.props?.name === "title") {
          return {
            tag: "meta",
            props: {
              name: "title",
              content: customTitle ?? DEFAULT_META_TITLE,
            },
          };
        }
        // Override og:title
        if (tag.tag === "meta" && tag.props?.property === "og:title") {
          return {
            tag: "meta",
            props: {
              property: "og:title",
              content: customTitle ?? DEFAULT_META_TITLE,
            },
          };
        }
        // Override twitter:title
        if (tag.tag === "meta" && tag.props?.property === "twitter:title") {
          return {
            tag: "meta",
            props: {
              property: "twitter:title",
              content: customTitle ?? DEFAULT_META_TITLE,
            },
          };
        }
        // Override apple-touch-icon if custom favicon is set
        if (
          tag.tag === "link" &&
          tag.props?.rel === "apple-touch-icon" &&
          faviconURL
        ) {
          return {
            tag: "link",
            props: {
              rel: "apple-touch-icon",
              href: this.#validUrl(faviconURL),
            },
          };
        }
        // Return original tag for everything else (including PWA tags)
        return tag;
      });
    }

    return this.#customConfig;
  }

  /**
   * Clears the current config so it can be refetched on the server for next render.
   */
  clearConfig() {
    this.#customConfig = null;
  }

  /**
   *
   * @param {import('express').Response} response
   * @param {number} code
   */
  async generate(response: Response, code = 200) {
    const tags = this.#customConfig ?? (await this.#fetchConfig());
    response.setHeader("Cache-Control", "no-store");
    response.status(code).send(`
       <!DOCTYPE html>
        <html lang="en">
          <head>
            <meta charset="UTF-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1.0" />
            ${this.#assembleMeta(tags)}
            <script type="module" crossorigin src="/index.js"></script>
            <link rel="stylesheet" href="/index.css">
          </head>
          <body>
            <div id="root" class="h-screen"></div>
          </body>
        </html>`);
  }

  /**
   * Generates the manifest.json file for the PWA application on the fly.
   * @param {import('express').Response} response
   * @param {number} code
   */
  async generateManifest(response: Response) {
    try {
      const { SystemSettings } = await import("../../models/systemSettings.ts");
      const manifestName = await SystemSettings.getValueOrFallback(
        { label: "meta_page_title" },
        DEFAULT_PRODUCT_NAME
      );
      const faviconURL = await SystemSettings.getValueOrFallback(
        { label: "meta_page_favicon" },
        null
      );

      let iconUrl = DEFAULT_FAVICON;
      if (faviconURL) {
        try {
          new URL(faviconURL);
          iconUrl = faviconURL;
        } catch {
          iconUrl = DEFAULT_FAVICON;
        }
      }

      const manifest = {
        name: manifestName,
        short_name: manifestName,
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        icons: [
          {
            src: iconUrl,
            sizes: "any",
            ...(iconUrl === DEFAULT_FAVICON ? { type: "image/svg+xml" } : {}),
          },
        ],
      };

      response.type("application/json").status(200).send(manifest).end();
    } catch (error) {
      this.#log(`error generating manifest: ${errorMessage(error)}`, error);
      response
        .type("application/json")
        .status(200)
        .send(this.#defaultManifest)
        .end();
    }
  }
}
