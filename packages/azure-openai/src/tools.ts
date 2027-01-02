import { z } from "zod";
import { azureOpenAIResponsesToolMetadataKey } from "./responses.js";
import { hostedTool, providerDataPart, type JsonValue, type ToolDefinition } from "@zhivex-ai/core/provider";

export interface AzureOpenAIWebSearchToolConfig {
  type?: "web_search_preview";
  search_context_size?: "small" | "medium" | "large" | "low" | "high";
  user_location?: {
    type: "approximate";
    city?: string;
    region?: string;
    country?: string;
    timezone?: string;
  };
}

export interface AzureOpenAIFileSearchToolConfig {
  vector_store_ids?: string[];
  max_num_results?: number;
  ranking_options?: Record<string, unknown>;
  filters?: Record<string, unknown>;
}

export interface AzureOpenAIMcpToolFilter {
  read_only?: boolean;
  tool_names?: string[];
}

export type AzureOpenAIMcpAllowedTools = string[] | AzureOpenAIMcpToolFilter;
export type AzureOpenAIMcpRequireApproval =
  | "never"
  | "always"
  | {
      always?: AzureOpenAIMcpToolFilter;
      never?: AzureOpenAIMcpToolFilter;
    };

type AzureOpenAIRemoteMcpToolSharedConfig = {
  server_label?: string;
  server_description?: string;
  headers?: Record<string, string>;
  authorization?: string;
  require_approval?: AzureOpenAIMcpRequireApproval;
  allowed_tools?: AzureOpenAIMcpAllowedTools;
};

export type AzureOpenAIRemoteMcpToolConfig =
  | (AzureOpenAIRemoteMcpToolSharedConfig & {
      server_url: string;
      connector_id?: never;
    })
  | (AzureOpenAIRemoteMcpToolSharedConfig & {
      server_url?: never;
      connector_id:
        | "connector_dropbox"
        | "connector_gmail"
        | "connector_googlecalendar"
        | "connector_googledrive"
        | "connector_microsoftteams"
        | "connector_outlookcalendar"
        | "connector_outlookemail"
        | "connector_sharepoint";
    });

export interface AzureOpenAIComputerUseToolConfig {
  environment: "browser" | "mac" | "windows" | "linux" | "ubuntu";
  display_width?: number;
  display_height?: number;
}

export interface AzureOpenAICodeInterpreterToolConfig {
  container:
    | string
    | {
        type: "auto";
        memory_limit?: "1g" | "4g" | "16g" | "64g";
        file_ids?: string[];
      };
}

export interface AzureOpenAIShellToolConfig {
  name?: string;
  cwd?: string;
  rootDir?: string;
  timeoutMs?: number;
  maxOutputLength?: number;
  execute?: (input: AzureOpenAIShellToolInput) => Promise<AzureOpenAIShellToolOutput> | AzureOpenAIShellToolOutput;
}

export interface AzureOpenAIShellToolInput {
  command?: string;
  action?: {
    command?: string;
    /** Commands requested by the model, in order. */
    commands?: string[];
    timeout_ms?: number | null;
    max_output_length?: number | null;
    maxOutputLength?: number;
  };
  maxOutputLength?: number;
  max_output_length?: number;
}

export interface AzureOpenAIShellToolOutput {
  stdout: string;
  stderr: string;
  outcome: {
    type: "exit" | "timeout";
    exitCode?: number;
  };
  maxOutputLength?: number;
}

export interface AzureOpenAIApplyPatchOperation {
  type: "create_file" | "update_file" | "delete_file";
  path: string;
  diff?: string;
}

export interface AzureOpenAIApplyPatchToolInput {
  operation: AzureOpenAIApplyPatchOperation;
}

export interface AzureOpenAIApplyPatchToolOutput {
  status: "completed" | "failed";
  output?: string;
}

export interface AzureOpenAIApplyPatchToolConfig {
  name?: string;
  rootDir?: string;
  applyOperation: (operation: AzureOpenAIApplyPatchOperation) => Promise<AzureOpenAIApplyPatchToolOutput> | AzureOpenAIApplyPatchToolOutput;
}

export interface AzureOpenAIToolSearchToolConfig {
  [key: string]: unknown;
}

const assertAzureOpenAIToolPathInsideRoot = async (rootDir: string | undefined, targetPath: string, label: string) => {
  if (!rootDir) {
    return targetPath;
  }

  const path = await import("node:path");
  const fs = await import("node:fs/promises");
  const root = path.resolve(rootDir);
  const lexical = path.resolve(root, targetPath);
  const lexicalRelative = path.relative(root, lexical);
  const escapes = (relative: string) => path.isAbsolute(relative) || relative.split(path.sep).includes("..");
  if (escapes(lexicalRelative)) {
    throw new Error(`Azure OpenAI ${label} path escapes rootDir.`);
  }

  let rootReal: string;
  try {
    const rootStat = await fs.lstat(root);
    if (rootStat.isSymbolicLink()) {
      throw new Error(`Azure OpenAI ${label} path escapes rootDir.`);
    }
    rootReal = await fs.realpath(root);
  } catch (error) {
    if (error instanceof Error && error.message.includes("escapes rootDir")) throw error;
    throw new Error(`Azure OpenAI ${label} rootDir is not an accessible directory.`);
  }

  const missing: string[] = [];
  let current = lexical;
  let resolvedExisting = rootReal;
  while (true) {
    try {
      resolvedExisting = await fs.realpath(current);
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw new Error(`Azure OpenAI ${label} path escapes rootDir.`);
      const parent = path.dirname(current);
      if (parent === current) throw new Error(`Azure OpenAI ${label} path escapes rootDir.`);
      missing.push(path.basename(current));
      current = parent;
    }
  }
  const resolved = missing.length === 0 ? resolvedExisting : path.resolve(resolvedExisting, ...missing.reverse());
  const relative = path.relative(rootReal, resolved);
  if (
    escapes(relative) ||
    (resolved !== rootReal && !resolved.startsWith(`${rootReal}${path.sep}`))
  ) {
    throw new Error(`Azure OpenAI ${label} path escapes rootDir.`);
  }
  return resolved;
};

export interface AzureOpenAIMcpApprovalRequest {
  type: "mcp_approval_request";
  id: string;
  arguments: string;
  name: string;
  server_label: string;
}

export interface AzureOpenAIMcpApprovalResponse {
  type: "mcp_approval_response";
  approval_request_id: string;
  approve: boolean;
  id?: string;
  reason?: string;
}

export interface AzureOpenAIMcpCall {
  type: "mcp_call";
  id: string;
  arguments: string;
  name: string;
  server_label: string;
  approval_request_id?: string;
  error?: string;
  output?: string;
  status?: "in_progress" | "completed" | "incomplete" | "calling" | "failed";
}

export interface AzureOpenAIMcpListTools {
  type: "mcp_list_tools";
  id?: string;
  server_label?: string;
  tools?: JsonValue;
}

export type AzureOpenAIProviderData =
  | { responseId: string }
  /** Output items of one response, replayed when the next request sets `store: false`. */
  | { type: "responses_output"; items: JsonValue[] }
  | AzureOpenAIMcpApprovalRequest
  | AzureOpenAIMcpApprovalResponse
  | AzureOpenAIMcpCall
  | AzureOpenAIMcpListTools;

const normalizeWebSearchConfig = (config: AzureOpenAIWebSearchToolConfig = {}) => ({
  ...config,
  ...(config.search_context_size === "small" ? { search_context_size: "low" } : {}),
  ...(config.search_context_size === "large" ? { search_context_size: "high" } : {})
});

export const azureOpenAIWebSearchTool = (config: AzureOpenAIWebSearchToolConfig = {}) =>
  hostedTool({
    name: "web_search",
    provider: "azure-openai",
    type: config.type ?? "web_search_preview",
    toolClass: "web-search",
    config: normalizeWebSearchConfig(config) as unknown as JsonValue
  });

export const azureOpenAIFileSearchTool = (config: AzureOpenAIFileSearchToolConfig = {}) =>
  hostedTool({
    name: "file_search",
    provider: "azure-openai",
    type: "file_search",
    toolClass: "file-search",
    config: config as unknown as JsonValue
  });

export const azureOpenAICodeInterpreterTool = (config: AzureOpenAICodeInterpreterToolConfig) =>
  hostedTool({
    name: "code_interpreter",
    provider: "azure-openai",
    type: "code_interpreter",
    toolClass: "code-execution",
    config: config as unknown as JsonValue
  });

export const azureOpenAIToolSearchTool = (config: AzureOpenAIToolSearchToolConfig = {}) =>
  hostedTool({
    name: "tool_search",
    provider: "azure-openai",
    type: "tool_search",
    toolClass: "tool-search",
    config: config as unknown as JsonValue
  });

export const azureOpenAIRemoteMcpTool = (config: AzureOpenAIRemoteMcpToolConfig) =>
  hostedTool({
    name: config.server_label ?? "mcp",
    provider: "azure-openai",
    type: "mcp",
    toolClass: "remote-mcp",
    requiresApproval: config.require_approval !== "never",
    config: config as unknown as JsonValue
  });

export const azureOpenAIMcpApprovalResponse = (response: Omit<AzureOpenAIMcpApprovalResponse, "type">) =>
  providerDataPart("azure-openai", {
    type: "mcp_approval_response",
    ...response
  });

export const azureOpenAIComputerUseTool = (config: AzureOpenAIComputerUseToolConfig) =>
  hostedTool({
    name: "computer",
    provider: "azure-openai",
    type: "computer_use_preview",
    toolClass: "computer-use",
    config: config as unknown as JsonValue
  });

const runAzureOpenAIShellCommand = async (
  input: AzureOpenAIShellToolInput,
  config: AzureOpenAIShellToolConfig
): Promise<AzureOpenAIShellToolOutput | { output: AzureOpenAIShellToolOutput[] }> => {
  if (config.execute) {
    return config.execute(input);
  }

  const single = input.command ?? input.action?.command;
  const commands = input.action?.commands?.length ? input.action.commands : single ? [single] : [];
  if (!commands.length) {
    throw new Error("Azure OpenAI shell tool did not provide a command.");
  }

  const { exec } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execAsync = promisify(exec);
  const requested = input.maxOutputLength ?? input.max_output_length ?? input.action?.maxOutputLength ?? input.action?.max_output_length ?? undefined;
  const maxBuffer = Math.max(1024, config.maxOutputLength ?? requested ?? 20000);
  // The output item must repeat the limit of the call.
  const limit = requested !== undefined ? { maxOutputLength: requested } : {};
  const timeout = config.timeoutMs ?? input.action?.timeout_ms ?? undefined;
  const cwd = config.rootDir
    ? await assertAzureOpenAIToolPathInsideRoot(config.rootDir, config.cwd ?? ".", "shell cwd")
    : config.cwd;

  const output: AzureOpenAIShellToolOutput[] = [];
  for (const command of commands) {
    try {
      const result = await execAsync(command, {
        cwd,
        timeout,
        maxBuffer
      });
      output.push({
        stdout: result.stdout,
        stderr: result.stderr,
        outcome: {
          type: "exit",
          exitCode: 0
        },
        ...limit
      });
    } catch (error) {
      const err = error as {
        stdout?: string;
        stderr?: string;
        code?: number;
        signal?: string;
        killed?: boolean;
        message?: string;
      };
      output.push({
        stdout: err.stdout ?? "",
        stderr: err.stderr ?? err.message ?? "",
        outcome: {
          type: err.killed || err.signal === "SIGTERM" ? "timeout" : "exit",
          exitCode: typeof err.code === "number" ? err.code : 1
        },
        ...limit
      });
    }
  }
  return output.length === 1 ? output[0]! : { output };
};

export const azureOpenAIShellTool = (
  config: AzureOpenAIShellToolConfig = {}
): ToolDefinition<z.ZodType<AzureOpenAIShellToolInput>, JsonValue> => ({
  name: config.name ?? "shell",
  description: "Run a shell command requested by the Azure OpenAI Responses shell tool.",
  requiresApproval: true,
  metadata: {
    [azureOpenAIResponsesToolMetadataKey]: "shell",
    "azure-openai.responses_tool_config": { environment: { type: "local" } }
  },
  schema: z.object({
    command: z.string().optional(),
    action: z
      .object({
        command: z.string().optional(),
        commands: z.array(z.string()).optional(),
        timeout_ms: z.number().nullable().optional(),
        max_output_length: z.number().nullable().optional(),
        maxOutputLength: z.number().optional()
      })
      .passthrough()
      .optional(),
    maxOutputLength: z.number().optional(),
    max_output_length: z.number().optional()
  }) as z.ZodType<AzureOpenAIShellToolInput>,
  execute: async (input) => runAzureOpenAIShellCommand(input, config) as unknown as JsonValue
});

const applyAzureOpenAIPatchOperation = async (
  operation: AzureOpenAIApplyPatchOperation,
  config: AzureOpenAIApplyPatchToolConfig
) => {
  if (config.rootDir) {
    const safePath = await assertAzureOpenAIToolPathInsideRoot(config.rootDir, operation.path, "apply_patch");
    return config.applyOperation({ ...operation, path: safePath });
  }

  return config.applyOperation(operation);
};

export const azureOpenAIApplyPatchTool = (
  config: AzureOpenAIApplyPatchToolConfig
): ToolDefinition<z.ZodType<AzureOpenAIApplyPatchToolInput>, JsonValue> => ({
  name: config.name ?? "apply_patch",
  description: "Apply a structured patch operation requested by the Azure OpenAI Responses apply_patch tool.",
  requiresApproval: true,
  metadata: {
    [azureOpenAIResponsesToolMetadataKey]: "apply_patch",
    "azure-openai.responses_tool_config": {}
  },
  schema: z.object({
    operation: z
      .object({
        type: z.enum(["create_file", "update_file", "delete_file"]),
        path: z.string(),
        diff: z.string().optional()
      })
      .passthrough()
  }) as z.ZodType<AzureOpenAIApplyPatchToolInput>,
  execute: async ({ operation }) => applyAzureOpenAIPatchOperation(operation, config) as unknown as JsonValue
});
