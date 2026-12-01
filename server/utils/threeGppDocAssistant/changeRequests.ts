import { load } from "cheerio";
import { invalid } from "../threeGppClassifier.ts";
import { curlText } from "../threeGppSources.ts";
import { type Signal } from "./common.ts";

export function parseChangeRequestsHtml(html: string) {
  const $ = load(String(html || ""));
  const items: {
    tdoc: string;
    spec: string;
    cr: string;
    revision: string;
    release: string;
    title: string;
    wgStatus: string;
    meeting: string;
    tsgStatus: string;
    withdrawn: boolean;
  }[] = [];
  $("tr").each((_, row) => {
    const cells = $(row).children("td");
    if (cells.length < 15) return;
    const tdoc =
      cells.eq(9).find('img[id="wgTdocDetailsImg"]').attr("title")?.trim() ||
      cells.eq(9).find("a").text().trim();
    if (!/^(?:S3i-?\d{5,8}|[SCR][P1-6]-\d{5,8}(?:r\d{1,2})?)$/i.test(tdoc))
      return;
    const cell = (index: number) => cells.eq(index).text().trim();
    items.push({
      tdoc,
      spec: cell(2),
      cr: cell(3),
      revision: cell(4),
      release: cell(7),
      title: cell(8),
      wgStatus: cell(10),
      meeting: cell(11),
      tsgStatus: cell(14),
      withdrawn: [cell(10), cell(14)].some((status) =>
        /^withdrawn$/i.test(status)
      ),
    });
  });
  return items;
}

export async function searchChangeRequests({
  spec,
  release,
  wgStatus,
  tsgStatus,
  meeting,
  workItem,
  includeWithdrawn = false,
  page = 1,
  signal,
}: Signal & {
  spec?: string;
  release?: string | number;
  wgStatus?: string;
  tsgStatus?: string;
  meeting?: string;
  workItem?: string;
  includeWithdrawn?: boolean;
  page?: number | string;
} = {}) {
  if (![spec, meeting, workItem].some((x) => typeof x === "string" && x.trim()))
    throw invalid("请填写规范号、会议或 Work Item。");
  const number = Number(page);
  if (!Number.isInteger(number) || number < 1 || number > 10000)
    throw invalid("页码无效。");
  const rel = String(release || "")
    .trim()
    .replace(/^rel-?/i, "");
  if (rel && !/^(?:[1-9]|[12]\d|30)$/.test(rel))
    throw invalid("Release 请填写数字，例如 18。");
  const params = new URLSearchParams({ q: "1", pageindex: String(number - 1) });
  for (const [key, value] of Object.entries({
    specnumber: spec,
    release: rel && String(Number(rel) + 175),
    wgstatus: wgStatus,
    tsgstatus: tsgStatus,
    meeting,
    workitem: workItem,
  })) {
    if (value) params.set(key, String(value).trim());
  }
  const portalUrl = "https://portal.3gpp.org/ChangeRequests.aspx?" + params;
  const html = await curlText(portalUrl, { signal, timeoutSec: 35 });
  const rows = parseChangeRequestsHtml(html);
  const $ = load(html);
  if (
    !rows.length &&
    !/rgNoRecords|No records to display|No records found|No change requests found/i.test(
      html
    ) &&
    !$('table[id*="rgCrList"]').length
  )
    throw invalid("未能读取 Portal 的 CR 列表，请稍后重试。", 502);
  const pageCount = Number(
    $(".rgInfoPart")
      .first()
      .text()
      .match(/in\s+([\d,]+)\s+pages?/i)?.[1]
      ?.replace(/,/g, "")
  );
  const hasMore =
    number < pageCount ||
    $('a[href*="rgCrListChangePage"]')
      .toArray()
      .some((el) => {
        const pageNumber = $(el)
          .attr("href")
          ?.match(/rgCrListChangePage=(\d+)_/i)?.[1];
        return Number(pageNumber) > number;
      });
  return {
    items: includeWithdrawn ? rows : rows.filter((r) => !r.withdrawn),
    totalFound: rows.length,
    withdrawnCount: rows.filter((r) => r.withdrawn).length,
    page: number,
    hasMore,
    portalUrl,
  };
}
