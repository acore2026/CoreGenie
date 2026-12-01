import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const AdmZip = (await import("adm-zip")).default;
const ExcelJS = (await import("exceljs")).default;
const {
  classifyDocId,
  matchSpecFilename,
  extractConferenceNumber,
  extractTdocIdsFromText,
} = await import("../../utils/threeGppClassifier.ts");
const assistant = await import("../../utils/threeGppDocAssistant.ts");
const sources = await import("../../utils/threeGppSources.ts");

test.each([
  ["S22403692", "tdoc", "S2-2403692"],
  ["S2-2500105r02", "tdoc", "S2-2500105r02"],
  ["S3i240296", "tdoc", "S3i240296"],
  ["RP-243021", "tdoc", "RP-243021"],
  ["23.501", "spec", "23.501"],
  ["23501", "spec", "23.501"],
  ["TS38.413", "spec", "38.413"],
  ["23501040", "spec", "23.501", "18.4.0"],
  ["23.501i40", "spec", "23.501", "18.4.0"],
  ["23.700-25-i00", "spec", "23.700-25", "18.0.0"],
  ["38101-1", "spec", "38.101-1"],
  ["37.716-44-22-100", "spec", "37.716-44-22", "1.0.0"],
  ["RFC 2697", "rfc", "rfc2697"],
  ["draft-mp-agntcy-ads-00", "ietf-draft", "draft-mp-agntcy-ads-00"],
  ["SWS-2450010", "workshop", "SWS-2450010"],
])(
  "%s routes to the expected document",
  (q, kind, normalizedId, version = undefined) => {
    const result = classifyDocId(q);
    expect(result).toMatchObject({ kind, normalizedId });
    if (version) expect(result.parsedSpec.requestedVersion).toBe(version);
  }
);

test("matches the exact spec and extracts the meeting number from an LI directory", () => {
  expect(
    matchSpecFilename(
      ["235014-i50.zip", "23501-i10.zip", "23501-i40.zip"],
      classifyDocId("23501").parsedSpec
    )
  ).toBe("23501-i40.zip");
  expect(extractConferenceNumber("TSGS3_LI_100", "S3i")).toBe(100);
});

test("CR status and title come from the WG row, even in a nested table", () => {
  const cells = [
    "",
    "",
    "23.501",
    "5473",
    "1",
    "F",
    "18.6.0",
    "Rel-18",
    "Withdrawn data in subscription",
    '<img id="wgTdocDetailsImg" title="S2-2407853">',
    "agreed",
    "SA2#164",
    "Nokia",
    "",
    "approved",
  ];
  const row = cells.map((c) => "<td>" + c + "</td>").join("");
  const html =
    "<table><tr><td><table><tr>" +
    row +
    "</tr><tr>" +
    row.replace("agreed", "withdrawn") +
    "</tr></table></td></tr></table>";
  expect(assistant.parseChangeRequestsHtml(html)).toEqual([
    expect.objectContaining({
      title: cells[8],
      tdoc: "S2-2407853",
      withdrawn: false,
      meeting: "SA2#164",
    }),
    expect.objectContaining({ withdrawn: true }),
  ]);
});

describe("mounted mirror", () => {
  let root: string, previous: string | undefined;
  const rel = "tsg_sa/WG2_Arch/TSGS2_164_Maastricht";
  const document = "S2-2407853";
  beforeEach(async () => {
    previous = process.env.THREE_GPP_LOCAL_MIRROR_DIR;
    root = await fs.mkdtemp(path.join(os.tmpdir(), "tdoc-mirror-"));
    process.env.THREE_GPP_LOCAL_MIRROR_DIR = root;
    await fs.mkdir(path.join(root, rel, "Docs"), { recursive: true });
    const zip = new AdmZip();
    zip.addFile("draft.rtf", Buffer.from("{\\rtf1 Fixture}"));
    zip.addFile("slides.pdf", Buffer.from("%PDF-1.4"));
    await fs.writeFile(
      path.join(root, rel, "Docs", document + ".zip"),
      zip.toBuffer()
    );
    await fs.writeFile(path.join(root, rel, "TdocsByAgenda.htm"), "agenda");
  });
  afterEach(async () => {
    if (previous === undefined) delete process.env.THREE_GPP_LOCAL_MIRROR_DIR;
    else process.env.THREE_GPP_LOCAL_MIRROR_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  test("lookup, extract, agenda and batch read from the same meeting and source", async () => {
    const onProgress = vi.fn();
    const r = await assistant.lookupDocument({
      q: document,
      hint: "164",
      onProgress,
    });
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ total: 1 })
    );
    expect(r).toMatchObject({ sourceId: "local-mirror", meetingNumber: 164 });
    expect(r.members.map((x) => x.name)).toEqual(["draft.rtf", "slides.pdf"]);
    const pdf = await assistant.extractDocMember({
      zipUrl: r.zipUrl,
      member: "slides.pdf",
    });
    expect(pdf.buffer.toString()).toBe("%PDF-1.4");
    const meeting = await assistant.resolveAgendaAndNotes({
      group: "SA2",
      meeting: "164",
    });
    expect(meeting.agenda).toHaveLength(1);
    const batch = await assistant.listBatchItems({
      mode: "url",
      url: sources.PUBLIC_FTP_BASE + rel + "/Docs/",
    });
    expect(batch.files[0].name).toBe(document + ".zip");
    const buffer = await assistant.buildBatchArchive({
      items: [{ url: batch.files[0].url }, { url: "bad-url" }],
    });
    expect(buffer).toMatchObject({ succeeded: 1, failed: 1 });
    expect(
      new AdmZip(buffer.buffer).getEntry(document + ".zip").getData()
    ).toEqual(
      await fs.readFile(path.join(root, rel, "Docs", document + ".zip"))
    );
  });
  test("cancelled lookup stops before probing a source", async () => {
    await expect(
      assistant.lookupDocument({ q: document, signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  test("resolves numbered agenda/report TDocs from Docs/TDoc_List and scans Inbox/ChairNotes", async () => {
    const ct1Rel = "tsg_ct/WG1_mm-cc-sm_ex-CN1/TSGC1_164_Calgary";
    await fs.mkdir(path.join(root, ct1Rel, "Agenda"), { recursive: true });
    await fs.mkdir(path.join(root, ct1Rel, "Docs"), { recursive: true });
    await fs.mkdir(path.join(root, ct1Rel, "Report"), { recursive: true });
    await fs.mkdir(path.join(root, ct1Rel, "Inbox", "ChairNotes"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(root, ct1Rel, "Agenda", "agenda.csv"),
      '"1","Opening of the meeting"\n'
    );

    const dummyZip = new AdmZip();
    dummyZip.addFile("agenda.docx", Buffer.from("PK"));
    for (const id of [
      "C1-266000",
      "C1-266005",
      "C1-266009",
      "C1-266011",
    ]) {
      await fs.writeFile(
        path.join(root, ct1Rel, "Docs", `${id}.zip`),
        dummyZip.toBuffer()
      );
    }
    await fs.writeFile(
      path.join(root, ct1Rel, "Inbox", "ChairNotes", "ChairNotes_Lena.doc"),
      Buffer.from("notes")
    );

    const book = new ExcelJS.Workbook();
    book.addWorksheet("TDoc_List").addRows([
      ["TDoc", "Title", "Source", "Type", "For"],
      [
        "C1-266000",
        "3GPP TSG CT1#164 - agenda for Tdoc allocation",
        "CT1 chair",
        "agenda",
        "Information",
      ],
      [
        "C1-266005",
        "3GPP TSG CT1#164 - agenda at end of meeting",
        "CT1 chair",
        "agenda",
        "Information",
      ],
      [
        "C1-266009",
        "Draft CT1#163 meeting report for approval",
        "MCC",
        "report",
        "Approval",
      ],
      [
        "C1-266011",
        "Final CT1#163 meeting report",
        "MCC",
        "report",
        "Approval",
      ],
    ]);
    await fs.writeFile(
      path.join(root, ct1Rel, "Docs", "TDoc_List_Meeting_CT1#164.xlsx"),
      Buffer.from(await book.xlsx.writeBuffer())
    );
    sources.clearDirCacheForTest();

    const ct1 = await assistant.resolveAgendaAndNotes({
      group: "CT1",
      meeting: "164",
    });
    expect(ct1.agenda.map((f) => f.name)).toEqual([
      "C1-266005.zip",
      "C1-266000.zip",
      "agenda.csv",
    ]);
    expect(ct1.agenda[0]).toMatchObject({
      tdoc: "C1-266005",
      title: "3GPP TSG CT1#164 - agenda at end of meeting",
    });
    expect(ct1.chairNotes.map((f) => f.name)).toEqual(["ChairNotes_Lena.doc"]);
    expect(ct1.reports.map((f) => f.name)).toEqual([
      "C1-266011.zip",
      "C1-266009.zip",
    ]);

    // Also verify SA2 Session Plan inside Agenda/ and INBOX/Chair_Notes/
    const sa2Rel = "tsg_sa/WG2_Arch/TSGS2_175_Dalian_2026-05";
    await fs.mkdir(path.join(root, sa2Rel, "Agenda"), { recursive: true });
    await fs.mkdir(path.join(root, sa2Rel, "INBOX", "Chair_Notes"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(root, sa2Rel, "Agenda", "agenda.csv"),
      '"1","Opening"\n'
    );
    await fs.writeFile(
      path.join(
        root,
        sa2Rel,
        "Agenda",
        "S2-2603539_SA2-175-Session Plan -r12.zip"
      ),
      dummyZip.toBuffer()
    );
    await fs.writeFile(
      path.join(root, sa2Rel, "INBOX", "Chair_Notes", "ChairNotes_Andy.doc"),
      Buffer.from("notes")
    );
    sources.clearDirCacheForTest();

    const sa2 = await assistant.resolveAgendaAndNotes({
      group: "SA2",
      meeting: "175",
    });
    expect(sa2.agenda.map((f) => f.name)).toEqual([
      "S2-2603539_SA2-175-Session Plan -r12.zip",
      "agenda.csv",
    ]);
    expect(sa2.chairNotes.map((f) => f.name)).toEqual(["ChairNotes_Andy.doc"]);
  });
});

test("Excel import preserves revisions and removes duplicate IDs", async () => {
  const book = new ExcelJS.Workbook();
  book
    .addWorksheet("TDocs")
    .addRows([["S22403692"], ["S2-2403692", "S2-2500105r02"]]);
  expect(
    (await assistant.parseBatchExcelBuffer(await book.xlsx.writeBuffer())).tdocs
  ).toEqual(["S2-2403692", "S2-2500105r02"]);
});

test("pasted filenames and prose keep first occurrence order and separate TDoc revisions", () => {
  expect(
    extractTdocIdsFromText(
      "请先看 RP243021、s22403692.zip，附件 S2-2403692。\n" +
        "S3i-240296 / S2-2403692R02 / s22403692r02 / SWS-230001，忽略 XS2-2403692 和 S2-123456789。"
    )
  ).toEqual([
    "RP-243021",
    "S2-2403692",
    "S3i240296",
    "S2-2403692r02",
    "SWS-230001",
  ]);
});
