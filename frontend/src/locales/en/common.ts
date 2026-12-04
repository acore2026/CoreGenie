import docAssistant from "./docAssistant.ts";

const TRANSLATIONS = {
  language_toggle: {
    aria_label: "Switch interface language",
    zh: "中文",
    en: "EN",
  },
  local_tools: {
    studio_create: "Build a tool with AI",
    studio_opening: "Opening your studio…",
    studio_error: "Could not open your tool studio. Please try again.",
    docAssistant,
    protocol: {
      title: "3GPP Document Lookup",
      description:
        "Enter a TDoc, 3GPP Spec, RFC, or IETF Draft ID to view the original document. You can also browse meeting agendas, chair's notes, and CRs, or batch-download selected files.",
      category: "3GPP Docs",
      label: "Document ID or filename",
      hint: "e.g. S2-2500105, 23.501, or RFC 2697",
      search: "Search",
      release: "Release",
      draft_release: "Draft (0.x–2.x)",
      revision: "Version",
      open: "Open PDF",
      generate_pdf: "Generate PDF",
      retry_pdf: "Retry PDF",
      download_zip: "Download 3GPP ZIP",
      copy: "Copy citation",
      copied: "Citation copied",
      manual: "Copy the citation below",
      refresh: "Refresh index",
      loading: "Searching…",
      loading_members: "Reading files inside archive…",
      directory: "Open ETSI directory",
      archive_directory: "Open 3GPP directory",
      checked: "Last checked",
      missing:
        "This version is not in the directory. Select another version or refresh the index.",
      failed: "Could not complete lookup. Please try again later.",
      folder: "Folder date",
      source_etsi: "ETSI Official PDF",
      source_3gpp: "3GPP Official Word Archive",
      source_etsi_short: "ETSI",
      source_3gpp_short: "3GPP Word",
      convert_notice:
        "This version is not yet published on ETSI and is converted online from the official 3GPP Word file. Pagination and some diagrams may differ slightly from the original Word document. Preview link is valid for 30 minutes.",
      members_count:
        "{{count}} documents in archive (converted individually on demand)",
      ki_members_count:
        "This version is split into {{count}} Key Issue (KI) documents. Search or pick a KI to generate its PDF.",
      sub_specs_only_title:
        "{{id}} contains {{count}} sub-specifications. Select a part to view:",
      sub_specs_related_title:
        "{{id}} also has {{count}} related sub-specifications:",
      sub_specs_filter_placeholder:
        "Filter sub-specs by number or topic, e.g. 01, 6G",
      sub_specs_ki_badge: "{{count}} KIs",
      filter_placeholder: "Filter by filename or KI, e.g. s06_04, user plane",
      filter_empty: "No matching documents.",
      status_cached: "Cached PDF",
      status_ready: "PDF ready — click to open",
      status_queued: "Queued…",
      status_downloading: "Downloading Word…",
      status_converting: "Converting to PDF…",
      progress_queued: "Queued for conversion…",
      progress_queued_pos: "Queued ({{count}} jobs ahead)…",
      progress_downloading:
        "1/2 Downloading Word from 3GPP ({{loaded}} / {{total}}, {{percent}}%)",
      progress_downloading_simple: "1/2 Downloading Word from 3GPP…",
      progress_converting: "2/2 Rendering PDF with LibreOffice…",
      progress_writing_pdf: "2/2 Writing PDF ({{size}} generated)…",
      progress_finalizing: "Saving PDF cache…",
      progress_elapsed: "Elapsed {{time}}",
      duration_sec: "{{sec}}s",
      duration_min: "{{min}}m",
      duration_min_sec: "{{min}}m {{rem}}s",
      progress_large_hint:
        "This document is large ({{size}}) and may take 1–4 minutes when diagram-heavy. It will be cached for instant opening next time.",
      no_members:
        "No readable documents found in archive. Please download the original 3GPP ZIP.",
    },
    nav: "3GPP Tools",
    title: "TDoc / CR Number Backfill",
    catalog_description:
      "Pick a tool by task. Look up 3GPP specs & TDocs, generate API version update CRs, export bulk TDoc allocation sheets, and backfill official TDoc/CR numbers.",
    api_cr: {
      title: "API Version Update CR Generator",
      category: "3GPP Proposals",
      summary:
        "Parse post-meeting API_impacts spreadsheets and batch-generate 'Update of info and externalDocs fields' CRs by Spec and Release.",
      description:
        "Upload API_impacts_TSGCT.xlsx (and optionally fetch or upload baseline Spec Word/YAML files) to organize Reason for change, calculate target API versions, and export CR Word files (matching C3-265629 format).",
      privacy:
        "Spreadsheet parsing, baseline reading, and CR generation run locally in your browser without uploading your files. One-click baseline fetch only downloads official published specs from the 3GPP archive.",
      next_step_link: "Go to Bulk TDoc Allocation Export",
      upload_section: "Select input files",
      step1_title: "1. Upload API_impacts workbook",
      step1_hint:
        "Upload API_impacts_TSGCT.xlsx, then filter by Spec, API name, or Release to focus on the CRs you need.",
      choose_impacts: "Select API_impacts Excel",
      clear_impacts: "Clear workbook",
      impacts_loaded:
        "Loaded sheets: {{sheets}}; {{rows}} source CR entries grouped into {{crs}} CR drafts.",
      step2_title: "2. Load baseline Spec files (optional)",
      step2_hint:
        "Fetch official baselines from 3GPP for selected specs in Step 1, or upload local Word/YAML files. Clauses, versions, and OpenAPI YAML are extracted automatically.",
      choose_baselines: "Upload local Word / YAML",
      fetch_official_selected: "Fetch selected baselines from 3GPP ({{count}})",
      fetch_official_single: "Fetch from 3GPP",
      fetching_official_progress:
        "Fetching baseline {{current}} / {{total}} from 3GPP: TS {{spec}} {{release}}…",
      fetch_official_done:
        "Fetched and applied {{count}} official baseline spec(s) from 3GPP archive.",
      fetch_official_partial:
        "Fetched {{succeeded}} baseline(s); {{failed}} failed (see error above — you can upload them manually).",
      baseline_download_failed:
        "Could not download baseline spec from the 3GPP archive. Please try again later or upload it manually.",
      official_archive_source: "View 3GPP archive sources",
      remove_baseline: "Remove baseline {{name}}",
      unknown_spec: "Unknown Spec",
      baseline_api_count: "{{count}} APIs extracted",
      config_title: "3. Meeting & CR cover defaults",
      config_hint:
        "Applied to all generated CR covers; editable at any time before export.",
      meeting_header: "Meeting header (top-left of cover)",
      meeting_location: "Meeting location & dates (optional)",
      tdoc_placeholder: "TDoc placeholder",
      source_wg: "Source to WG",
      source_tsg: "Source to TSG",
      body_mode: "OpenAPI YAML body mode",
      body_full_yaml: "Full Annex YAML (C3-265629 style)",
      body_header_only:
        "Header info / externalDocs only (omit remaining lines)",
      cr_date: "CR date",
      copyright_year: "Copyright year",
      cr_template: "CR Word template (built-in official template by default)",
      choose_cr_template: "Use custom template",
      reset_cr_template: "Reset to default",
      default_cr_template_hint:
        "Uses the official 3GPP CR_template_CT3.docx (CR-Form-v13.0.1) styles by default.",
      custom_cr_template_loaded: "Current template: {{name}}",
      rules_title: "Parsing & version bump rules",
      rules: [
        "Each source CR row in API impacts may affect multiple specs; YAML filename prefixes (e.g. TS29574_... -> 29.574) are grouped automatically by target Spec and Release.",
        "Impact severity is parsed from Other comments first (backward incompatible / backward compatible feature / backward compatible correction), falling back to Cat (B/C -> feature, F/D/A -> correction) with a review note.",
        "Multiple source CRs affecting the same API are deduplicated and bumped by the highest severity: frozen releases (e.g. Rel-18/19) bump major/minor/patch, while open releases (e.g. Rel-20) bump -alpha.N per TS 29.501.",
        "Generated CRs follow CR-Form-v13.0.1 with Word Track Changes and work directly with Bulk TDoc Allocation Export and TDoc / CR Number Backfill.",
      ],
      reading_excel: "Reading API_impacts workbook…",
      reading_baseline: "Parsing baseline {{current}} / {{total}}…",
      preview_heading: "CR Draft Preview · Showing {{visible}} / {{total}}",
      selected_summary: "{{count}} selected for export",
      select_all: "Select all shown",
      deselect_all: "Deselect all",
      filter_spec: "Filter by Spec # or API name (space or comma separated)",
      filter_spec_placeholder: "e.g. 29.574, 29.522, or Ndccf",
      filter_release: "Filter by Release",
      filter_result: "{{count}} matching CR draft(s).",
      filter_no_results:
        "No matching CRs. Adjust the Spec #, API name, or Release filter.",
      all_releases: "All Releases",
      cr_card_meta: "{{apis}} API(s) · Baseline: {{baseline}}",
      no_baseline: "No baseline matched (enter versions manually)",
      download_single: "Download Word",
      current_ts_version: "Current TS version",
      target_ts_version: "Target TS version (externalDocs)",
      work_item: "Work item code",
      clauses_affected: "Clauses affected",
      draft_release_alpha:
        "Open / draft Release (uses -alpha.N API versioning)",
      api_clause: "Annex clause",
      api_old_version: "Current API version",
      api_new_version: "Target API version",
      impact_level: {
        major: "Backward incompatible (major)",
        minor: "Compatible feature (minor)",
        patch: "Compatible correction (patch)",
      },
      inferred_note: "Inferred from Cat — please verify",
      potentially_missing: "Potentially missing impacts noted: {{notes}}",
      preview_reason: "Preview Reason for change text",
      export_hint:
        "Exports selected CRs into a ZIP archive with a manifest. Review Track Changes in Word, then use Bulk TDoc Allocation Export if needed.",
      export_zip: "Download selected CRs ZIP ({{count}})",
      exporting: "Generating CRs…",
      export_progress: "Generating CR {{current}} / {{total}}…",
      export_single_done: "Generated and downloaded {{name}}.",
      export_zip_done: "Generated {{count}} CR(s) and downloaded ZIP.",
      empty:
        "Upload API_impacts_TSGCT.xlsx to review API versions and generate CRs here.",
      manifest_filename: "generation-manifest.json",
      report_no_baseline: "Not uploaded (placeholder template)",
      report_fields: {
        spec: "Spec",
        release: "Release",
        filename: "Filename",
        currentTsVersion: "Current TS Version",
        targetTsVersion: "Target TS Version",
        clausesAffected: "Clauses Affected",
        apiCount: "Affected APIs",
        baselineFile: "Baseline File",
      },
      errors: {
        api_impacts_columns:
          "Missing 'API impacts' and 'TDoc #' / 'Spec #' columns. Please upload an API_impacts workbook.",
        api_impacts_empty:
          "No API impact entries containing .yaml filenames were found.",
      },
    },
    tdoc_alloc: {
      title: "Bulk TDoc Allocation Export",
      category: "3GPP Proposals · Step 1",
      summary:
        "Extract cover metadata from Word proposals, fill in Agenda items, and export Template_Bulk_TDoc_Allocation.xlsx.",
      description:
        "Select Word proposals (CR, pCR, technical contribution, or LS) to extract Title, Source, Release, Spec, Version, Related WIs, and Category automatically, fill in Agenda item and Contact ID, and export the 3GPP bulk TDoc allocation Excel sheet.",
      privacy:
        "All Word and Excel files are parsed and generated locally in your browser without uploading to the server.",
      next_step_link: "Next step: TDoc / CR Number Backfill",
      select_section: "Select Word proposals and optional template",
      step1_title: "1. Select Word proposals",
      step1_hint:
        "Supports CR, pCR (Pseudo-CR), technical contributions, and LS (.docx). Up to 50 files per batch; ~$ temporary files are ignored automatically.",
      step2_title: "2. Upload blank allocation template (optional)",
      step2_hint:
        "If omitted, exports directly with the standard 21-column Template_Bulk_TDoc_Allocation.xlsx header. Upload your blank 3GU template here if you want to keep its sheet name and styling.",
      choose_template: "Select blank Excel template",
      clear_template: "Remove template",
      template_loaded: "Writing into template: {{name}}",
      batch_title: "Batch meeting settings",
      batch_hint:
        "Fill in values and click 'Apply to all proposals', or edit individual cards below.",
      apply_batch: "Apply to all proposals",
      batch_applied: "Applied batch settings to all current proposals.",
      contact_id_placeholder: "Optional 3GU Contact ID",
      batch_agenda: "Default Agenda item",
      batch_source: "Override Source (optional)",
      leave_blank_keep: "Leave blank to keep original Source",
      agenda_by_release:
        "Agenda item by Release (overrides default Agenda item):",
      preview_heading: "Review records · Exporting {{active}} / {{total}}",
      unknown_type: "Unknown type",
      missing_agenda: "Missing Agenda item",
      more_columns:
        "More columns (Sort order, Revision of, CR/rev, LS fields, etc.)",
      export_hint:
        "Exports all 21 standard columns with version numbers and agenda items stored as text so Excel will not reformat them.",
      export_excel: "Export Allocation Excel ({{count}})",
      export_done: "Exported {{count}} record(s) to {{name}}.",
      empty:
        "Select Word proposals or a folder to review extracted fields and export the bulk TDoc allocation sheet.",
    },
    catalog: {
      standards: "3GPP Standards Workflow",
      planned: "Coming Soon",
      documents: "Document Utilities",
      documents_hint:
        "Batch-rename files or organize scattered documents by topic.",
      data: "Spreadsheets & Data",
      data_hint:
        "Merge Excel sheets, detect duplicates, or diff two versions of a table.",
      meetings: "Meeting Collaboration",
      meetings_hint:
        "Extract action items, owners, and due dates from meeting minutes.",
    },
    category: "3GPP Proposals · Step 2",
    tool_summary:
      "Batch-fill official TDoc / CR numbers from the meeting list and rename Word drafts.",
    contributor_label: "Contributor: {{name}}",
    contributors: {
      "protocol-finder": "Jiaming Liu / Hao Jing",
      "api-cr-generator": "Xuefei Zhang",
      "tdoc-allocation": "Xuefei Zhang",
      "proposal-fill": "Caixia Qi",
    },
    open_tool: "Open tool",
    back_to_tools: "Back to Tools",
    example_title: "Example: backfill official numbers into drafts",
    example_context:
      "You have drafted a CR and the meeting TDoc list now has official TDoc and CR numbers. This tool fills them into your drafts automatically.",
    example_before: "Before · Word draft",
    example_after: "After · Exported copy",
    example_before_values: "TDoc C4-26xxxx; CR xxx; Current version blank.",
    example_after_values: "TDoc C4-265196; CR 0419; Current version 20.1.0.",
    example_note:
      "Ordinary technical proposals only update the TDoc number (e.g. replacing C4-26xxxx with the official TDoc) while leaving body text untouched. Numbers above are illustrative; actual values come from your selected list. After verifying matches, download the ZIP with updated Word copies and a report.",
    description:
      "Update Word drafts with official numbers from a 3GPP TDoc_List workbook. Download or upload the meeting list, select Word proposals, verify matches, and download renamed copies.",
    privacy:
      "Word proposals are processed locally in your browser and never uploaded. Original files are untouched. The server only fetches official meeting lists from 3GPP.",
    select_files: "Select local files",
    meeting_title: "1. Select meeting TDoc list",
    meeting_hint:
      "Choose an Excel workbook (.xlsx) downloaded from 3GPP containing a TDoc_List sheet (up to 20 MB per file).",
    working_group: "Working Group",
    official_meeting: "Meeting",
    choose_meeting: "Select a meeting",
    load_meetings: "Load 3GPP meetings",
    loading_meetings: "Loading meetings…",
    download_list: "Download & use list",
    downloading_list: "Downloading list…",
    download_failed:
      "Could not load the official list. Please retry or upload an Excel file manually.",
    latest_meeting_hint:
      "Defaults to the latest started dated meeting. Please verify the meeting; select manually if dates are missing. Downloading replaces the loaded list.",
    meetings_stale:
      "3GPP server is temporarily unreachable; showing cached meetings. Verify selection or upload a list manually.",
    manual_list_hint: "Or upload an Excel TDoc list you already downloaded.",
    official_source: "View official list source",
    choose_excel: "Select Excel",
    clear_meetings: "Clear meeting lists",
    meeting_files: "Loaded meeting lists",
    remove_meeting: "Remove meeting list {{name}}",
    meeting_loaded: "Loaded {{files}} list(s), {{count}} proposal records",
    meeting_record_count: "{{count}} records",
    read_meeting_progress: "Reading meeting list {{current}} / {{total}}…",
    choose_meeting_first: "Please add a meeting list first",
    record_source: "Source: {{name}} / TDoc_List / Row {{row}}",
    documents_title: "2. Select Word proposals",
    documents_hint:
      "Add the meeting list first, then select Word files (.docx) or a folder. Up to 50 files per batch, 20 MB per file, 100 MB total.",
    choose_documents: "Select Word files",
    choose_folder: "Select folder",
    rules_title: "Matching rules & supported formats",
    rules: [
      "Supports CR-Form-v13.0.1 covers and ordinary technical proposals with Title and Source in first-page paragraphs or tables. Legacy .doc is not supported.",
      "Matches by Title, Spec, Release, and Source. If multiple records match, pick one manually.",
      "CRs fill TDoc, CR #, rev, and Current version. Ordinary proposals fill only the TDoc number. If CR revision is empty in the list, the existing rev is kept.",
      "If an existing non-placeholder value differs from the list, explicit confirmation is required. Spec, Release, Source, and body content remain unchanged.",
      "Changing the meeting list re-runs matching; please re-check before export. Up to 20 lists (100 MB total) can be combined.",
      "Folder selection includes subfolders and ignores Word temporary files starting with ~$.",
      "Numbers inside headers, protected fields, or digitally signed files cannot be modified.",
    ],
    reading: "Reading local files…",
    exporting: "Generating…",
    read_progress: "Reading proposal {{current}} / {{total}}…",
    export_progress: "Generating proposal {{current}} / {{total}}…",
    preview: "Review matches & changes · {{count}} file(s)",
    clear: "Clear files",
    remove_file: "Remove {{name}}",
    naming: "Output filename",
    name_number: "TDoc number only, e.g. C4-265196.docx",
    name_preserve: "Replace leading number and keep the rest of filename",
    matching_record: "Matched meeting list record",
    choose_record: "Select a record",
    no_match:
      "No record with matching title found. Check the meeting list or document title.",
    ambiguous: "Multiple matching records found — please select one",
    metadata_conflict:
      "Title matched, but Spec, Release, or Source differs — please review and select",
    row: "Row {{row}}",
    field: "Field",
    before: "Before",
    after: "After",
    state: "Action",
    blank: "Blank",
    conflict: "Needs confirmation",
    fill: "Fill",
    unchanged: "Keep",
    metadata_difference:
      "{{field}} differs: document has {{before}}, list has {{after}} (will not be modified).",
    confirm_conflicts:
      "I verified this match and confirm overwriting the differing TDoc, CR, rev, or Current version values above.",
    output_name: "Output filename: {{name}}",
    exclude: "Skip this file",
    excluded: "Skipped by user",
    pending: "Match or confirmation pending",
    export: "Generate & Download ZIP",
    export_hint:
      "Generates all confirmed files plus a summary report; files with errors, name collisions, or unconfirmed conflicts are skipped. Verify exported files in Word before submission.",
    export_done:
      "Generated {{count}} file(s), skipped {{skipped}}. Summary report included in ZIP.",
    empty:
      "Select a meeting list and Word proposals to inspect matches and field changes here.",
    fields: {
      tdoc: "TDoc #",
      cr: "CR #",
      revision: "CR rev",
      version: "Current version",
      spec: "Spec #",
      release: "Release",
      source: "Source",
    },
    report: {
      filename: "processing-report.json",
      original: "Original File",
      output: "Output File",
      status: "Status",
      record: "Matched Record",
      changes: "Changes",
      field: "Field",
      before: "Before",
      after: "After",
      success: "Generated",
    },
    errors: {
      file_type: "Unsupported file type. Please choose a {{extension}} file.",
      file_size: "File exceeds 20 MB. Please reduce its size and try again.",
      expanded_size: "Uncompressed archive is too large or complex to process.",
      invalid_package:
        "Could not read file. Verify it is intact, unencrypted, and opens in Excel or Word.",
      missing_sheet:
        "TDoc_List worksheet not found. Please select a 3GPP meeting TDoc list.",
      missing_columns:
        "Meeting list is missing required columns: TDoc, Title, or Source.",
      no_records: "No readable proposal records found in the meeting list.",
      no_documents: "No .docx files found in the selected folder.",
      no_meeting_files: "No .xlsx meeting list files found in the folder.",
      meeting_count:
        "Up to 20 meeting lists per batch. Remove existing lists or select fewer files.",
      meeting_size:
        "Meeting lists exceed 100 MB in total. Add them in batches.",
      batch_count:
        "Up to 50 files per batch. Clear the list or select fewer files.",
      batch_size: "Selected files exceed 100 MB in total. Process in batches.",
      signed_document:
        "Digitally signed or macro-enabled documents are not supported.",
      protected_document:
        "Document protection is enabled. Save an editable copy in Word first.",
      template:
        "Could not uniquely locate the CR cover table. Only one CR cover per file is supported.",
      technical_template:
        "Could not uniquely read Title and Source on the first page. Check the cover layout.",
      metadata:
        "Could not read Title, Spec, Release, or Source from the cover. Check the template.",
      tdoc_location:
        "Could not uniquely locate the TDoc number at the start of the document. Keep a placeholder like C4-26xxx and retry.",
      complex_field:
        "Target field contains track changes, content controls, or automatic fields and cannot be edited safely. Body track changes are preserved.",
      record_values:
        "Selected record has missing or unsupported TDoc, CR, or version values. Check the Excel row.",
      unconfirmed: "Please confirm conflicting fields first.",
      duplicate:
        "Multiple files resolve to the same output filename. Skip duplicates or switch to preserving the rest of the filename.",
      no_output:
        "No files were generated. Check the status of each file and retry.",
      read_failed:
        "Could not process this file. Verify it opens cleanly and retry.",
    },
  },
  public_page: {
    home: "CoreGenie Home",
    back_home: "Back to Home",
    navigation: "Navigation",
    eyebrow: "CoreGenie · 3GPP & Knowledge Workbench",
    title: "Delegate the legwork,",
    title_end: "focus on decisions.",
    description:
      "From 3GPP proposals to daily research, let assistants search specs, compare contributions, and draft reports while you track progress and save results.",
    register: "Create account",
    login: "Sign in",
    login_start: "Sign in to start",
    enter: "Open Workbench",
    have_account: "Already have an account? Sign in",
    note: "Start with a question or a file.",
    how: "How it works",
    workflow_title: "Clear progress from source to result.",
    workflow: {
      source: {
        title: "Bring your files & goal",
        description:
          "Upload documents or pick meetings, TDocs, and topics to tell the assistant what you need.",
      },
      plan: {
        title: "Follow steps & steer anytime",
        description:
          "Keep task plans and files side by side. Inspect active steps and refine requirements whenever needed.",
      },
      result: {
        title: "Keep results & continue",
        description:
          "Review reports with citations, keep generated files in your workspace, and download or ask follow-ups.",
      },
    },
    preview_heading: "How a task runs",
    preview_label: "Workbench example",
    preview_workspace: "3GPP Proposal Workspace",
    example: "Example",
    your_task: "Your task",
    sample_prompt:
      "Compare these proposals, summarize key differences, and cite all source TDocs.",
    sample_source: "Meeting TDocs & reference specs",
    steps: {
      read: "Read proposals & reference materials",
      compare: "Summarize technical differences",
      write: "Generate report with source citations",
    },
    sample_result: "Proposal-Comparison-Report.md",
    sample_result_hint: "Comparison · Key Differences · References",
    preview_caption:
      "Illustrative example; actual results depend on your inputs.",
    auth_title: "Start with a question,",
    auth_title_end: "finish with clarity.",
    auth_description:
      "Documents, chats, 3GPP tools, and generated outputs in one workbench.",
    footer: "Cited sources, visible progress.",
  },
  task_plan: {
    title: "Task Plan",
  },
  auth_page: {
    sign_in_failed: "Sign in failed. Please try again.",
    codes_title: "Save account recovery codes",
    codes_description:
      "Use these recovery codes if you forget your password. They are shown only once — download and store them safely before continuing.",
    codes_copy: "Copy codes",
    codes_copied: "Recovery codes copied",
    codes_copy_failed: "Copy failed. Please download instead.",
    codes_download: "Download recovery codes",
    codes_continue: "Saved — continue to sign in",
    login_title: "Welcome back",
    login_description: "Sign in to continue your work and access 3GPP tools.",
    username: "Username",
    password: "Password",
    username_hint:
      "2–64 characters, starting with a lowercase letter, using lowercase letters, digits, dots, underscores, @, or hyphens.",
    password_hint: "At least 8 characters.",
    register_description: "Create an account to start using CoreGenie.",
    no_account: "No account yet?",
    have_account: "Already have an account?",
    forgot_password: "Forgot password?",
    reset_description:
      "Enter your username and two recovery codes to verify your account.",
    recovery_code: "Recovery code {{number}}",
    new_password: "New password",
    reset_new_description: "Choose a new password for signing in.",
    reset_success: "Password reset complete. Please sign in again.",
    reset_invalid: "Recovery token expired. Please verify again.",
    submitting: "Submitting…",
    failed: "Request failed. Please try again.",
    password_mismatch: "Passwords do not match.",
  },
  oauth: {
    title: "Sign in to CoreGenie",
    description: "Sign in with your Huawei account to continue.",
    continue: "Sign in with Huawei account",
    connecting: "Redirecting to sign in…",
    finishing: "Completing sign in…",
    retry: "Reconnect",
    account_hint:
      "An account is created automatically on first sign-in — no separate registration needed.",
    managed: "Name and employee ID are synced from your Huawei account.",
    display_name: "Name",
    employee_number: "Employee ID",
    logout_failed: "Sign out incomplete. Check your network and try again.",
    errors: {
      expired:
        "Session expired. Please sign in with your Huawei account again.",
      suspended: "Account suspended. Please contact an administrator.",
      failed:
        "Huawei account sign-in failed. Please retry or contact an administrator.",
      unavailable:
        "Sign-in service is temporarily unavailable. Please try again later.",
    },
  },
  login: {
    "multi-user": {
      welcome: "Welcome!",
      "placeholder-username": "Enter username",
      "placeholder-password": "Enter password",
      login: "Sign in",
      validating: "Validating…",
      "forgot-pass": "Forgot password",
      reset: "Reset",
    },
    "sign-in": "Sign in to {{appName}}",
    registration: {
      title: "Create account",
      description: "Register to access this CoreGenie instance.",
      "create-account": "Create account",
      creating: "Creating account…",
      "confirm-password": "Confirm password",
      "already-have-account": "Already have an account? Sign in",
      failed: "Registration failed.",
      "complete-title": "Account created",
      "complete-description":
        "Your account is ready. An administrator may need to assign workspaces before you start chatting.",
      "sign-in": "Continue to sign in",
    },
    "password-reset": {
      title: "Reset password",
      description: "Provide the required details to reset your password.",
      "recovery-codes": "Recovery codes",
      "back-to-login": "Back to sign in",
    },
  },
  workbench_nav: {
    label: "Workspace navigation",
    home: "Home",
    new_chat: "New Chat",
    workspaces: "Workspaces",
    search: "Search workspaces and chats",
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
    close: "Close sidebar",
    brand_alt: "Brand logo",
  },
  "sidebar-create": {
    title: "Create",
    thread: "New Chat",
    "creating-thread": "Creating chat…",
    "thread-hint": "In current workspace",
    workspace: "New Workspace",
    "confirm-workspace": "Create workspace",
    "creating-workspace": "Creating workspace…",
    "workspace-hint": "Create a dedicated workspace",
    "no-workspace": "Please create or select a workspace first.",
    "thread-failed": "Failed to create chat.",
  },
  "sidebar-workspace-menu": {
    title: "Workspace actions",
    settings: "Workspace settings",
  },
  workspace_list: {
    view_threads: "Show chats in {{name}}",
    hide_threads: "Hide chats in {{name}}",
    view_threads_short: "Chats",
    hide_threads_short: "Hide",
    thread_heading: "Chat history",
    expand: "Expand {{name}}",
    collapse: "Collapse {{name}}",
    reorder: "Drag to reorder workspace: {{name}}",
    rename_workspace: "Rename workspace",
    rename_thread: "Rename chat",
    rename_failed: "Rename failed. Please retry.",
    reorder_failed: "Could not save workspace order. Please retry.",
    create_thread: "New chat in {{name}}",
    threads: "Chats in {{name}}",
    loading: "Loading chats…",
    retry: "Failed to load chats — click to retry",
    empty: "No chats yet",
    default_thread: "Default chat",
    show_more: "Show {{count}} more chats",
    show_less: "Show fewer chats",
    thread_options: "Chat actions",
    mark_delete: "Select chat to delete",
    marked_delete: "Selected for deletion",
    undo_mark: "Unselect",
    delete_selected: "Delete selected chats",
    delete_thread: "Delete chat",
    delete_confirm:
      "Delete this chat? All messages will be permanently removed.",
    delete_failed: "Could not delete chat. Please retry.",
    deleted: "Chat deleted",
  },
  workspace_groups: {
    global: "Global",
    global_checkbox: "Visible to everyone",
    visibility_hint:
      "Personal groups only appear in your sidebar; global groups are visible to everyone. Workspace permissions remain unchanged.",
    global_hint:
      "Visible to everyone; workspaces inside follow their own permissions.",
    quick_move: "Quick move workspaces",
    move_personal_hint:
      "Updates only your sidebar; workspace permissions remain unchanged.",
    move_global_hint:
      "Updates the global group for everyone; workspace permissions remain unchanged.",
    move_search: "Search workspaces",
    move_select_all: "Select all shown",
    move_selected: "{{count}} selected",
    move_target: "Move to",
    move_action: "Move selected",
    moving: "Moving…",
    move_limit: "You can move up to 100 workspaces at once.",
    move_empty: "No workspaces available to move in this group.",
    move_no_match: "No matching workspaces.",
    move_failed: "Could not move workspaces. Refresh and try again.",
    private: "Private Workspaces",
    public: "Shared Workspaces",
    ungrouped: "Ungrouped",
    empty: "No workspaces",
    create: "New Group",
    create_in: "New group in {{scope}}",
    create_and_assign: "Create group & move",
    edit: "Edit group",
    edit_named: "Edit group: {{name}}",
    assign: "Set group",
    name: "Group name",
    placeholder: "e.g. SA2 Research, Daily Tasks",
    belongs_to: "In {{scope}}",
    personal_hint:
      "Organizes your sidebar without changing access permissions. Groups and stars sync across devices.",
    duplicate: "A group with this name already exists here.",
    save_failed: "Could not sync group. Please retry later.",
    delete: "Delete group",
    confirm_delete: "Confirm delete group",
    delete_hint:
      "Workspaces in this group will return to Ungrouped; nothing is deleted.",
    cancel: "Cancel",
    save: "Save",
    close: "Close",
  },
  favorites: {
    workspaces: "Starred Workspaces",
    star: "Star",
    unstar: "Unstar",
    star_thread: "Star chat: {{name}}",
    unstar_thread: "Unstar chat: {{name}}",
    unstar_workspace: "Unstar workspace: {{name}}",
    empty: "Star a workspace from its menu to pin it here.",
    save_failed: "Could not sync stars. Please try again.",
  },
  profile_settings: {
    edit_account: "Account Settings",
    profile_picture: "Avatar",
    profile_picture_alt: "User avatar",
    profile_picture_hint: "Click avatar to change",
    remove_profile_picture: "Remove avatar",
    username: "Username",
    username_placeholder: "Enter username",
    new_password: "New password",
    new_password_placeholder: "Leave blank to keep current password",
    password_description: "Password must be at least 8 characters",
    bio: "Bio",
    bio_placeholder: "Tell us a little about yourself…",
    preferences: "Preferences",
    cancel: "Cancel",
    update_account: "Save changes",
    theme: "Theme",
    language: "Language",
    failed_upload: "Failed to upload avatar: {{error}}",
    upload_success: "Avatar uploaded.",
    failed_remove: "Failed to remove avatar: {{error}}",
    profile_updated: "Profile updated.",
    failed_update_user: "Failed to update account: {{error}}",
    account: "Account",
    support: "Support",
    system_prompt: "Personal system prompt",
    system_prompt_description:
      "Applied to all your chats with lower priority than global and Agent prompts.",
    system_prompt_placeholder:
      "Add personal preferences, formatting rules, or working conventions…",
    admin: "Admin Console",
    admin_view: "Admin View",
    admin_view_description: "Show workspaces for all users",
    signout: "Sign out",
  },
  common: {
    cancel: "Cancel",
    search: "Search",
    username_requirements:
      "Username must be 2–64 characters, start with a lowercase letter, and contain only lowercase letters, digits, underscores, hyphens, or dots.",
  },
  help: {
    navigation: "Help & Examples",
  },
  personal_skills: {
    title: "Skills Hub",
  },
  globalKnowledge: {
    title: "Shared Knowledge",
    menuHint: "Share, search, and download files",
  },
  scheduledJobs: {
    workspaceAction: "Scheduled Jobs",
  },
  "workspace-invite": {
    action: "Invite members",
  },
  chat_window: {
    thread_by: "Created by {{username}}",
    thread_processing: "Processing…",
    workspace_files: {
      title: "Workspace Files",
    },
  },
  networkAuth: {
    unavailable:
      "Cannot reach the server. Network authentication may be required.",
    offline: "Network connection lost. Will retry automatically when back.",
    open: "Open network login",
    retry: "Retry",
    checking: "Checking…",
  },
};

export default TRANSLATIONS;
