import { openAIRealtimeMcpMetadataKey } from "./realtime.js";
import { z } from "zod";
import {
  hostedTool,
  providerDataPart,
  toolInputJsonSchema,
  type JsonValue,
  type ToolDefinition,
  type ToolExecutionResult
} from "@zhivex-ai/core/provider";
import type { OpenAIPromptCacheTtl } from "./types.js";

export interface OpenAIWebSearchToolConfig {
  type?: "web_search" | "web_search_2025_08_26";
  search_context_size?: "small" | "medium" | "large" | "low" | "high";
  user_location?: {
    type: "approximate";
    city?: string;
    region?: string;
    country?: string;
    timezone?: string;
  };
  filters?: {
    allowed_domains?: string[];
    blocked_domains?: string[];
  };
  external_web_access?: boolean;
}

export interface OpenAIFileSearchToolConfig {
  vector_store_ids?: string[];
  max_num_results?: number;
  ranking_options?: Record<string, unknown>;
  filters?: Record<string, unknown>;
}

export interface OpenAIMcpToolFilter {
  read_only?: boolean;
  tool_names?: string[];
}

export type OpenAIMcpAllowedTools = string[] | OpenAIMcpToolFilter;
export type OpenAIMcpRequireApproval =
  | "never"
  | "always"
  | {
      always?: OpenAIMcpToolFilter;
      never?: OpenAIMcpToolFilter;
    };

export type OpenAIConnectorId =
  | "connector_dropbox"
  | "connector_gmail"
  | "connector_googlecalendar"
  | "connector_googledrive"
  | "connector_microsoftteams"
  | "connector_outlookcalendar"
  | "connector_outlookemail"
  | "connector_sharepoint";

type OpenAIRemoteMcpToolSharedConfig = {
  server_label?: string;
  server_description?: string;
  headers?: Record<string, string>;
  authorization?: string;
  require_approval?: OpenAIMcpRequireApproval;
  allowed_tools?: OpenAIMcpAllowedTools;
  allowed_callers?: OpenAIProgrammaticToolCaller[];
};

export type OpenAIRemoteMcpToolConfig =
  | (OpenAIRemoteMcpToolSharedConfig & {
      server_url: string;
      connector_id?: never;
    })
  | (OpenAIRemoteMcpToolSharedConfig & {
      server_url?: never;
      connector_id: OpenAIConnectorId;
    });

export interface OpenAIComputerUseToolConfig {
  environment: "browser" | "mac" | "windows" | "linux" | "ubuntu";
  display_width?: number;
  display_height?: number;
}

export interface OpenAICodeInterpreterToolConfig {
  container:
    | string
    | {
        type: "auto";
        memory_limit?: "1g" | "4g" | "16g" | "64g";
        file_ids?: string[];
      };
  allowed_callers?: OpenAIProgrammaticToolCaller[];
}

export interface OpenAIShellToolConfig {
  name?: string;
  cwd?: string;
  rootDir?: string;
  timeoutMs?: number;
  maxOutputLength?: number;
  allowedCallers?: OpenAIProgrammaticToolCaller[];
  environment?: OpenAILocalShellEnvironment;
  execute?: (
    input: OpenAIShellToolInput
  ) => Promise<OpenAIShellToolOutput | OpenAIShellToolOutput[]> | OpenAIShellToolOutput | OpenAIShellToolOutput[];
}

export type OpenAIHostedShellEnvironment =
  | {
      type: "container_auto";
      skills?: Array<{ type: "skill_reference"; skill_id: string; version?: number | "latest" }>;
      network_policy?: OpenAIHostedShellNetworkPolicy;
    }
  | {
      type: "container_reference";
      container_id: string;
      skills?: Array<{ type: "skill_reference"; skill_id: string; version?: number | "latest" }>;
      network_policy?: OpenAIHostedShellNetworkPolicy;
    };

export interface OpenAIHostedShellNetworkPolicy {
  type: "allowlist";
  allowed_domains: string[];
  domain_secrets?: Array<{ domain: string; name: string; value: string }>;
}

export interface OpenAILocalShellEnvironment {
  type: "local";
  skills?: Array<{ name: string; description?: string; path: string }>;
}

export type OpenAIShellEnvironment = OpenAIHostedShellEnvironment | OpenAILocalShellEnvironment;

export interface OpenAIHostedShellToolConfig {
  environment: OpenAIHostedShellEnvironment;
  allowedCallers?: OpenAIProgrammaticToolCaller[];
}

export interface OpenAIShellToolInput {
  command?: string;
  action?: {
    command?: string;
    commands?: string[];
    timeout_ms?: number;
    max_output_length?: number;
    maxOutputLength?: number;
  };
  maxOutputLength?: number;
  max_output_length?: number;
}

export interface OpenAIShellToolOutput {
  stdout: string;
  stderr: string;
  outcome: {
    type: "exit" | "timeout";
    exitCode?: number;
    exit_code?: number;
  };
  maxOutputLength?: number;
}

export interface OpenAIApplyPatchOperation {
  type: "create_file" | "update_file" | "delete_file";
  path: string;
  diff?: string;
}

export interface OpenAIApplyPatchToolConfig {
  name?: string;
  rootDir?: string;
  allowedCallers?: OpenAIProgrammaticToolCaller[];
  applyOperation: (operation: OpenAIApplyPatchOperation) => Promise<OpenAIApplyPatchToolOutput> | OpenAIApplyPatchToolOutput;
}

export interface OpenAIApplyPatchToolInput {
  operation: OpenAIApplyPatchOperation;
}

export interface OpenAIApplyPatchToolOutput {
  status: "completed" | "failed";
  output?: string;
}

export interface OpenAIToolSearchToolConfig {
  [key: string]: unknown;
}

export type OpenAIProgrammaticToolCaller = "direct" | "programmatic";

export interface OpenAIProgrammaticToolOptions {
  allowedCallers?: OpenAIProgrammaticToolCaller[];
  outputSchema?: z.ZodTypeAny;
}

const openAIResponsesToolMetadataKey = "openai.responses_tool_type";
const openAIResponsesFunctionConfigMetadataKey = "openai.responses_function_config";

const assertOpenAIToolPathInsideRoot = async (rootDir: string | undefined, targetPath: string, label: string) => {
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
    throw new Error(`OpenAI ${label} path escapes rootDir.`);
  }

  let rootReal: string;
  try {
    const rootStat = await fs.lstat(root);
    if (rootStat.isSymbolicLink()) {
      throw new Error(`OpenAI ${label} path escapes rootDir.`);
    }
    rootReal = await fs.realpath(root);
  } catch (error) {
    if (error instanceof Error && error.message.includes("escapes rootDir")) throw error;
    throw new Error(`OpenAI ${label} rootDir is not an accessible directory.`);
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
      if (code !== "ENOENT") throw new Error(`OpenAI ${label} path escapes rootDir.`);
      const parent = path.dirname(current);
      if (parent === current) throw new Error(`OpenAI ${label} path escapes rootDir.`);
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
    throw new Error(`OpenAI ${label} path escapes rootDir.`);
  }
  return resolved;
};

export interface OpenAIMcpApprovalRequest {
  type: "mcp_approval_request";
  id: string;
  arguments: string;
  name: string;
  server_label: string;
}

export interface OpenAIMcpApprovalResponse {
  type: "mcp_approval_response";
  approval_request_id: string;
  approve: boolean;
  id?: string;
  reason?: string;
}

export interface OpenAIMcpCall {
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

export interface OpenAIMcpListTools {
  type: "mcp_list_tools";
  id?: string;
  server_label?: string;
  tools?: JsonValue;
}

export interface OpenAIRealtimeMcpMetadata {
  type: "mcp_list_tools" | "mcp_approval_request" | "mcp_approval_response" | "mcp_call";
  status:
    | "in_progress"
    | "completed"
    | "failed"
    | "approval_required"
    | "approved"
    | "rejected"
    | "arguments_delta"
    | "arguments_done";
  item_id?: string;
  approval_request_id?: string;
  server_label?: string;
  name?: string;
  approve?: boolean;
  reason?: string;
  arguments?: JsonValue;
  delta?: JsonValue;
  tools?: JsonValue;
  output?: JsonValue;
  error?: JsonValue;
  raw_event?: JsonValue;
}

export interface OpenAIRealtimeMcpApprovalResultOptions {
  approvalRequestId: string;
  name: string;
  approve: boolean;
  reason?: string;
  itemId?: string;
}

const normalizeWebSearchConfig = (config: OpenAIWebSearchToolConfig = {}) => ({
  ...config,
  ...(config.search_context_size === "small" ? { search_context_size: "low" } : {}),
  ...(config.search_context_size === "large" ? { search_context_size: "high" } : {})
});

export const openAIWebSearchTool = (config: OpenAIWebSearchToolConfig = {}) =>
  hostedTool({
    name: "web_search",
    provider: "openai",
    type: config.type ?? "web_search",
    toolClass: "web-search",
    config: normalizeWebSearchConfig(config) as unknown as JsonValue
  });

export const openAIFileSearchTool = (config: OpenAIFileSearchToolConfig = {}) =>
  hostedTool({
    name: "file_search",
    provider: "openai",
    type: "file_search",
    toolClass: "file-search",
    config: config as unknown as JsonValue
  });

export const openAICodeInterpreterTool = (config: OpenAICodeInterpreterToolConfig) =>
  hostedTool({
    name: "code_interpreter",
    provider: "openai",
    type: "code_interpreter",
    toolClass: "code-execution",
    config: config as unknown as JsonValue
  });

export const openAIToolSearchTool = (config: OpenAIToolSearchToolConfig = {}) =>
  hostedTool({
    name: "tool_search",
    provider: "openai",
    type: "tool_search",
    toolClass: "tool-search",
    config: config as unknown as JsonValue
  });

export const openAIProgrammaticToolCallingTool = () =>
  hostedTool({
    name: "programmatic_tool_calling",
    provider: "openai",
    type: "programmatic_tool_calling",
    toolClass: "code-execution"
  });

export const openAIProgrammaticTool = <TSchema extends z.ZodTypeAny, TResult>(
  definition: ToolDefinition<TSchema, TResult>,
  options: OpenAIProgrammaticToolOptions = {}
): ToolDefinition<TSchema, TResult> => ({
  ...definition,
  metadata: {
    ...definition.metadata,
    [openAIResponsesFunctionConfigMetadataKey]: {
      allowed_callers: options.allowedCallers ?? ["programmatic"],
      ...(options.outputSchema ? { output_schema: toolInputJsonSchema(options.outputSchema) } : {})
    } as unknown as JsonValue
  }
});

export const openAIRemoteMcpTool = (config: OpenAIRemoteMcpToolConfig) =>
  hostedTool({
    name: config.server_label ?? "mcp",
    provider: "openai",
    type: "mcp",
    toolClass: "remote-mcp",
    requiresApproval: config.require_approval !== "never",
    config: config as unknown as JsonValue
  });

export const openAIMcpApprovalResponse = (response: Omit<OpenAIMcpApprovalResponse, "type">) =>
  providerDataPart("openai", {
    type: "mcp_approval_response",
    ...response
  });

export const openAIRealtimeMcpApprovalResult = (
  response: OpenAIRealtimeMcpApprovalResultOptions
): ToolExecutionResult => ({
  toolCallId: response.approvalRequestId,
  toolName: response.name,
  output: {
    type: "mcp_approval_response",
    approve: response.approve,
    ...(response.reason ? { reason: response.reason } : {})
  },
  isError: false,
  providerMetadata: {
    [openAIRealtimeMcpMetadataKey]: {
      type: "mcp_approval_response",
      status: response.approve ? "approved" : "rejected",
      approval_request_id: response.approvalRequestId,
      approve: response.approve,
      ...(response.itemId ? { id: response.itemId } : {}),
      ...(response.reason ? { reason: response.reason } : {})
    }
  }
});

export const openAIPromptCacheBreakpoint = (breakpoint?: { ttl?: OpenAIPromptCacheTtl }) =>
  providerDataPart("openai", {
    type: "prompt_cache_breakpoint",
    mode: "explicit",
    ...(breakpoint?.ttl ? { ttl: breakpoint.ttl } : {})
  });

export const openAIComputerUseTool = (config: OpenAIComputerUseToolConfig) =>
  hostedTool({
    name: "computer",
    provider: "openai",
    type: "computer_use_preview",
    toolClass: "computer-use",
    config: config as unknown as JsonValue
  });

const runOpenAIShellCommand = async (
  input: OpenAIShellToolInput,
  config: OpenAIShellToolConfig
): Promise<OpenAIShellToolOutput[]> => {
  if (config.execute) {
    const result = await config.execute(input);
    return Array.isArray(result) ? result : [result];
  }

  const commands =
    input.action?.commands?.length
      ? input.action.commands
      : [input.command ?? input.action?.command].filter((command): command is string => Boolean(command));
  if (!commands.length) {
    throw new Error("OpenAI shell tool did not provide a command.");
  }

  const { exec } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execAsync = promisify(exec);
  const maxBuffer = Math.max(
    1024,
    config.maxOutputLength ??
      input.maxOutputLength ??
      input.max_output_length ??
      input.action?.maxOutputLength ??
      input.action?.max_output_length ??
      20000
  );
  const cwd = config.rootDir
    ? await assertOpenAIToolPathInsideRoot(config.rootDir, config.cwd ?? ".", "shell cwd")
    : config.cwd;

  const output: OpenAIShellToolOutput[] = [];
  for (const command of commands) {
    try {
      const result = await execAsync(command, {
        cwd,
        timeout: config.timeoutMs ?? input.action?.timeout_ms,
        maxBuffer
      });
      output.push({
        stdout: result.stdout,
        stderr: result.stderr,
        outcome: { type: "exit", exit_code: 0 },
        maxOutputLength: maxBuffer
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
          exit_code: typeof err.code === "number" ? err.code : 1
        },
        maxOutputLength: maxBuffer
      });
    }
  }
  return output;
};

export const openAIHostedShellTool = (config: OpenAIHostedShellToolConfig) =>
  hostedTool({
    name: "shell",
    provider: "openai",
    type: "shell",
    toolClass: "shell",
    config: {
      environment: config.environment,
      ...(config.allowedCallers ? { allowed_callers: config.allowedCallers } : {})
    } as unknown as JsonValue
  });

export const openAIShellTool = (config: OpenAIShellToolConfig = {}): ToolDefinition<z.ZodType<OpenAIShellToolInput>, JsonValue> => ({
  name: config.name ?? "shell",
  description: "Run a shell command requested by the OpenAI Responses shell tool.",
  requiresApproval: true,
  metadata: {
    [openAIResponsesToolMetadataKey]: "shell",
    "openai.responses_tool_config": {
      environment: config.environment ?? { type: "local" },
      ...(config.allowedCallers ? { allowed_callers: config.allowedCallers } : {})
    } as unknown as JsonValue
  },
  schema: z.object({
    command: z.string().optional(),
    action: z
      .object({
        command: z.string().optional(),
        commands: z.array(z.string()).optional(),
        timeout_ms: z.number().optional(),
        max_output_length: z.number().optional(),
        maxOutputLength: z.number().optional()
      })
      .passthrough()
      .optional(),
    maxOutputLength: z.number().optional(),
    max_output_length: z.number().optional()
  }) as z.ZodType<OpenAIShellToolInput>,
  execute: async (input) => runOpenAIShellCommand(input, config) as unknown as JsonValue
});

const applyOpenAIPatchOperation = async (
  operation: OpenAIApplyPatchOperation,
  config: OpenAIApplyPatchToolConfig
) => {
  if (config.rootDir) {
    const safePath = await assertOpenAIToolPathInsideRoot(config.rootDir, operation.path, "apply_patch");
    return config.applyOperation({ ...operation, path: safePath });
  }

  return config.applyOperation(operation);
};

export const openAIApplyPatchTool = (
  config: OpenAIApplyPatchToolConfig
): ToolDefinition<z.ZodType<OpenAIApplyPatchToolInput>, JsonValue> => ({
  name: config.name ?? "apply_patch",
  description: "Apply a structured patch operation requested by the OpenAI Responses apply_patch tool.",
  requiresApproval: true,
  metadata: {
    [openAIResponsesToolMetadataKey]: "apply_patch",
    "openai.responses_tool_config": {
      ...(config.allowedCallers ? { allowed_callers: config.allowedCallers } : {})
    }
  },
  schema: z.object({
    operation: z
      .object({
        type: z.enum(["create_file", "update_file", "delete_file"]),
        path: z.string(),
        diff: z.string().optional()
      })
      .passthrough()
  }) as z.ZodType<OpenAIApplyPatchToolInput>,
  execute: async ({ operation }) => applyOpenAIPatchOperation(operation, config) as unknown as JsonValue
});
