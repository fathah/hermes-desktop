import { expect, it } from "vitest";
import { planChatRoute, routeIntent } from "./chat-route-policy";

// @lat: [[chat-routing#Standalone requests]]
it("limits local choices to complete standalone requests", () => {
  expect(routeIntent("Hey, how’s it going?")).toBe("chat");
  expect(routeIntent("Could you read src/main.ts?")).toBe("read_file");
  expect(routeIntent("Search the web for space launches")).toBe("web_search");
  for (const text of [
    "Search online again",
    "Search the web for the same query",
    "Search the web for this",
    "Google Drive documents",
    "Hello, can you check the deployment?",
    "Read README.md\nThen update it",
    "Thanks" + " ".repeat(600) + "please fix the build",
  ]) {
    expect(routeIntent(text), text).toBe("direct");
  }
  expect(routeIntent("Search online for music and email the results")).toBe(
    "shortlist",
  );
});

// @lat: [[chat-routing#Shortlist boundaries]]
it("ranks names using only the excerpt and never fills empty slots with unrelated names", () => {
  const first = "Investigate the GitHub deployment logs ".padEnd(256, ".");
  const last = " ".repeat(250) + "Docker";
  const message = first + "sensitive".repeat(1000) + last;
  const catalog = {
    tools: ["terminal", "read_file", "sensitive_data", "github_logs"],
    skills: ["unrelated", "docker", "sensitive"],
  };
  expect(planChatRoute(message, catalog, true)).toEqual({
    kind: "jev",
    message: first + last,
    candidates: {
      tools: ["github_logs", "terminal", "read_file"],
      skills: ["docker"],
    },
  });
  expect(planChatRoute(message, catalog, false)).toBeNull();
});
