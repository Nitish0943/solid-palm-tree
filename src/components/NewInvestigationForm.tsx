"use client";

import { AlertCircle, FileCode2, Loader2, Play, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import type {
  InvestigationInput,
  SourceFileInput,
  SupportedLanguage,
} from "@/lib/schemas/investigation";

interface NewInvestigationFormProps {
  value: InvestigationInput;
  onChange: (next: InvestigationInput) => void;
  onSubmit: () => void;
  onLoadSample: () => void;
  onReset: () => void;
  isAnalyzing: boolean;
  validationError: string | null;
}

export function NewInvestigationForm({
  value,
  onChange,
  onSubmit,
  onLoadSample,
  onReset,
  isAnalyzing,
  validationError,
}: NewInvestigationFormProps) {
  function handleLanguageChange(language: SupportedLanguage) {
    onChange({ ...value, language });
  }

  function handleFileChange(index: number, patch: Partial<SourceFileInput>) {
    const nextFiles = value.sourceFiles.map((file, idx) =>
      idx === index ? { ...file, ...patch } : file
    );
    onChange({ ...value, sourceFiles: nextFiles });
  }

  function handleAddFile() {
    if (value.sourceFiles.length >= 5) return;
    const ext = value.language === "typescript" ? "ts" : "js";
    const nextIndex = value.sourceFiles.length + 1;
    const newFile: SourceFileInput = {
      id: `file-${Date.now()}-${nextIndex}`,
      fileName: `src/module${nextIndex}.${ext}`,
      content: "",
    };
    onChange({
      ...value,
      sourceFiles: [...value.sourceFiles, newFile],
    });
  }

  function handleRemoveFile(index: number) {
    if (value.sourceFiles.length <= 1) return;
    onChange({
      ...value,
      sourceFiles: value.sourceFiles.filter((_, idx) => idx !== index),
    });
  }

  return (
    <section
      aria-labelledby="investigation-form-heading"
      className="flex flex-col rounded-lg border border-[#233046] bg-[#111827]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#233046] px-4 py-3">
        <div>
          <h2
            id="investigation-form-heading"
            className="text-sm font-semibold text-slate-100"
          >
            Error &amp; Source Input
          </h2>
          <p className="text-xs text-slate-400">
            Paste a JavaScript or TypeScript stack trace and relevant source files.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onLoadSample}
            disabled={isAnalyzing}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3952] bg-[#162032] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2c44] disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            Load Sample Bug
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={isAnalyzing}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#233046] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-[#172033] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="flex flex-col gap-5 p-4"
        noValidate
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="text-xs font-medium text-slate-300">
            Target Runtime Language
          </legend>
          <div
            role="radiogroup"
            aria-label="Target Runtime Language"
            className="inline-flex w-fit rounded-md border border-[#233046] bg-[#0b0f17] p-1"
          >
            {(["typescript", "javascript"] as const).map((lang) => {
              const selected = value.language === lang;
              return (
                <button
                  key={lang}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleLanguageChange(lang)}
                  className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                    selected
                      ? "bg-sky-500 text-slate-950"
                      : "text-slate-300 hover:text-slate-100"
                  }`}
                >
                  {lang === "typescript" ? "TypeScript" : "JavaScript"}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="error-log-input"
            className="text-xs font-medium text-slate-200"
          >
            Error Log / Stack Trace <span className="text-rose-400">*</span>
          </label>
          <textarea
            id="error-log-input"
            name="errorLog"
            rows={5}
            value={value.errorLog}
            onChange={(e) => onChange({ ...value, errorLog: e.target.value })}
            placeholder="TypeError: Cannot read properties of undefined (reading 'trim')&#10;    at normalizeUserEmail (src/utils/userParser.ts:7:20)"
            className="w-full rounded-md border border-[#233046] bg-[#0b0f17] px-3 py-2 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
            required
          />
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-200">
              Source Files ({value.sourceFiles.length}/5) <span className="text-rose-400">*</span>
            </span>
            <button
              type="button"
              onClick={handleAddFile}
              disabled={isAnalyzing || value.sourceFiles.length >= 5}
              className="inline-flex items-center gap-1 rounded-md border border-[#2a3952] bg-[#162032] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2c44] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add File
            </button>
          </div>

          <div className="space-y-3">
            {value.sourceFiles.map((file, index) => {
              const nameInputId = `source-file-name-${file.id}`;
              const codeInputId = `source-file-code-${file.id}`;
              return (
                <div
                  key={file.id}
                  className="overflow-hidden rounded-md border border-[#233046] bg-[#0b0f17]"
                >
                  <div className="flex items-center gap-2 border-b border-[#233046] bg-[#141d2e] px-3 py-2">
                    <FileCode2
                      className="h-4 w-4 shrink-0 text-sky-400"
                      aria-hidden="true"
                    />
                    <label htmlFor={nameInputId} className="sr-only">
                      Source file {index + 1} path
                    </label>
                    <input
                      id={nameInputId}
                      type="text"
                      value={file.fileName}
                      onChange={(e) =>
                        handleFileChange(index, { fileName: e.target.value })
                      }
                      placeholder="src/utils/example.ts"
                      className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:bg-[#0b0f17] focus:outline-none"
                    />
                    {value.sourceFiles.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(index)}
                        disabled={isAnalyzing}
                        aria-label={`Remove ${file.fileName || `file ${index + 1}`}`}
                        className="rounded p-1 text-slate-400 transition-colors hover:bg-[#1e2c44] hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                  <label htmlFor={codeInputId} className="sr-only">
                    Source code for {file.fileName || `file ${index + 1}`}
                  </label>
                  <textarea
                    id={codeInputId}
                    rows={7}
                    value={file.content}
                    onChange={(e) =>
                      handleFileChange(index, { content: e.target.value })
                    }
                    placeholder="// Paste the failing TypeScript or JavaScript module here..."
                    className="w-full resize-y bg-[#0b0f17] px-3 py-2 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-400 focus:outline-none"
                    spellCheck={false}
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="expected-behavior-input"
            className="text-xs font-medium text-slate-200"
          >
            Expected Behavior <span className="text-slate-400">(optional)</span>
          </label>
          <textarea
            id="expected-behavior-input"
            name="expectedBehavior"
            rows={2}
            value={value.expectedBehavior ?? ""}
            onChange={(e) =>
              onChange({ ...value, expectedBehavior: e.target.value })
            }
            placeholder="Describe what should happen instead (e.g., return empty string or throw ValidationError on missing email)."
            className="w-full rounded-md border border-[#233046] bg-[#0b0f17] px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
          />
        </div>

        {validationError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-2.5 text-xs text-rose-200"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
              aria-hidden="true"
            />
            <span>{validationError}</span>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t border-[#233046] pt-4">
          <p className="text-xs text-slate-400">
            Code is analyzed statically and never executed.
          </p>

          <button
            type="submit"
            disabled={isAnalyzing}
            className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Analyzing Failure…
              </>
            ) : (
              <>
                <Play className="h-4 w-4" aria-hidden="true" />
                Analyze Failure
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}
