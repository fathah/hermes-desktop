import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPicker } from "../ModelPicker";
import { useModelConfig } from "./useModelConfig";

vi.mock("../../../hooks/useDiscoveredModels", () => ({
  useDiscoveredModels: () => ({
    models: [],
    status: "unsupported",
  }),
}));

vi.mock("../../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

interface SavedModel {
  id: string;
  name: string;
  provider: string;
  model: string;
  baseUrl: string;
  createdAt: number;
}

function Harness(): React.JSX.Element {
  const { modelGroups } = useModelConfig("work");
  const labels = modelGroups.flatMap((group) =>
    group.models.map((model) => model.label),
  );
  return <output data-testid="models">{JSON.stringify(labels)}</output>;
}

// Exposes the grouping shape (header brand + each model's routing provider) so a
// test can assert brand grouping without changing routing.
function GroupHarness(): React.JSX.Element {
  const { modelGroups } = useModelConfig();
  const shape = modelGroups.map((g) => ({
    provider: g.provider,
    label: g.providerLabel,
    models: g.models.map((m) => ({ model: m.model, provider: m.provider })),
  }));
  return <output data-testid="groups">{JSON.stringify(shape)}</output>;
}

describe("useModelConfig", () => {
  let savedModels: SavedModel[];
  let emitModelLibraryChanged: (() => void) | null;

  beforeEach(() => {
    savedModels = [
      {
        id: "codex-gpt-55",
        name: "Codex CLI GPT-5.5",
        provider: "codex-cli",
        model: "gpt-5.5",
        baseUrl: "",
        createdAt: 1,
      },
    ];
    emitModelLibraryChanged = null;

    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: {
        getModelConfig: vi.fn(async () => ({
          provider: "codex-cli",
          model: "gpt-5.5",
          baseUrl: "",
        })),
        listModels: vi.fn(async () => savedModels),
        onConnectionConfigChanged: vi.fn(() => vi.fn()),
        onModelLibraryChanged: vi.fn((callback: () => void) => {
          emitModelLibraryChanged = callback;
          return vi.fn();
        }),
        setModelConfig: vi.fn(async () => true),
      },
    });
  });

  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(window, "hermesAPI");
  });

  it("reloads the chat picker when the model library changes", async () => {
    render(<Harness />);

    await waitFor(() => {
      expect(screen.getByTestId("models")).toHaveTextContent(
        "Codex CLI GPT-5.5",
      );
    });
    expect(window.hermesAPI.listModels).toHaveBeenCalledWith({
      view: "chat",
      profile: "work",
    });

    savedModels = [
      ...savedModels,
      {
        id: "deepseek-v4-pro",
        name: "DeepSeek V4 Pro",
        provider: "deepseek",
        model: "deepseek-v4-pro",
        baseUrl: "",
        createdAt: 2,
      },
    ];

    await act(async () => {
      emitModelLibraryChanged?.();
    });

    await waitFor(() => {
      expect(screen.getByTestId("models")).toHaveTextContent("DeepSeek V4 Pro");
    });
  });

  // @lat: [[model-selection#Removing a provider from Chat#Open picker refresh]]
  it("clears a removed brand from the open picker, model count and search", async () => {
    function Picker(): React.JSX.Element {
      const config = useModelConfig("work");
      return (
        <ModelPicker
          {...config}
          onOpen={config.reload}
          onSelectModel={config.selectModel}
        />
      );
    }
    const remaining = savedModels;
    savedModels = [
      ...remaining,
      {
        id: "atlas",
        name: "Atlas project model",
        provider: "custom",
        model: "atlas-qa",
        baseUrl: "https://api.atlascloud.ai/v1",
        createdAt: 2,
      },
    ];
    render(<Picker />);
    fireEvent.click(await screen.findByRole("button", { name: "gpt-5.5" }));
    fireEvent.click(await screen.findByText("AtlasCloud"));
    expect(screen.getByText("Atlas project model")).toBeVisible();
    expect(
      screen.getByText("chat.allModels").closest("button"),
    ).toHaveTextContent("2");

    savedModels = remaining;
    await act(async () => emitModelLibraryChanged?.());
    expect(screen.queryByText("AtlasCloud")).toBeNull();
    expect(
      screen.getByText("chat.allModels").closest("button"),
    ).toHaveTextContent("1");
    expect(screen.getByText("Codex CLI GPT-5.5")).toBeVisible();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "atlas-qa" },
    });
    expect(screen.getByText("chat.noModelsMatch")).toBeVisible();
  });

  it("groups a custom Hermes One model under the Hermes One brand while keeping custom routing", async () => {
    savedModels = [
      {
        id: "hs-swift",
        name: "hermesone-swift",
        provider: "custom",
        model: "hermesone-swift",
        baseUrl: "https://inference.hermesone.org/v1",
        createdAt: 1,
      },
    ];

    render(<GroupHarness />);

    await waitFor(() => {
      const groups = JSON.parse(
        screen.getByTestId("groups").textContent || "[]",
      );
      const hs = groups.find(
        (g: { label: string }) => g.label === "Hermes One",
      );
      expect(hs).toBeTruthy();
      // Not lumped under the generic OpenAI-compatible bucket.
      expect(hs.provider).toBe("hermesone");
      // Routing stays on `custom` + the base URL so the request still resolves.
      expect(hs.models[0]).toEqual({
        model: "hermesone-swift",
        provider: "custom",
      });
    });
  });
});
