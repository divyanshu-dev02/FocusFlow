import { describe, expect, it } from "vitest";
import {
  containsObviousIdentifier,
  createChatCompletionsRequest,
  createResponsesRequest,
  extractChatCompletionReflection,
  extractAgentReflection,
  MAX_CONTEXT_LENGTH,
  validateAgentInput,
} from "./agent.js";

const reflection = {
  reflection: "A predictable transition may help the learner feel ready.",
  suggestions: [{ title: "Offer a choice", detail: "Let the learner choose between two familiar activities." }],
  educatorQuestion: "Which option seemed most comfortable today?",
};

describe("educator-support agent contract", () => {
  it("requires explicit consent and short, non-empty context", () => {
    expect(validateAgentInput({ context: "Help me plan", consent: false })).toBeNull();
    expect(validateAgentInput({ context: "  ", consent: true })).toBeNull();
    expect(validateAgentInput({ context: "x".repeat(MAX_CONTEXT_LENGTH + 1), consent: true })).toBeNull();
    expect(validateAgentInput({ context: "  Help me plan  ", consent: true })).toEqual({
      context: "Help me plan",
      consent: true,
      focusArea: "general",
    });
    expect(validateAgentInput({ context: "Transition cue", consent: true, focusArea: "transition" })).toEqual({
      context: "Transition cue",
      consent: true,
      focusArea: "transition",
    });
    expect(validateAgentInput({ context: "Transition cue", consent: true, focusArea: "unknown" })).toEqual({
      context: "Transition cue",
      consent: true,
      focusArea: "general",
    });
  });

  it("detects and rejects obvious email or phone identifiers", () => {
    expect(containsObviousIdentifier("Contact parent@example.org for details")).toBe(true);
    expect(containsObviousIdentifier("Call 555-234-5678 after class")).toBe(true);
    expect(containsObviousIdentifier("How can I offer two calm choices before math?")).toBe(false);
    expect(validateAgentInput({ context: "Email parent@example.org", consent: true })).toBeNull();
  });

  it("requests a bounded, structured, non-persistent response without camera data", () => {
    const request = createResponsesRequest("Suggest a calm transition.", "test-model");
    const serialized = JSON.stringify(request);
    expect(request).toMatchObject({
      model: "test-model",
      max_output_tokens: 500,
      store: false,
      text: { format: { type: "json_schema", strict: true } },
    });
    expect(serialized).toContain("Suggest a calm transition.");
    expect(serialized).not.toContain("video");
    expect(serialized).not.toContain("camera");
  });

  it("requests strict JSON from Groq and parses only valid structured suggestions", () => {
    const request = createChatCompletionsRequest("Suggest a calm transition.", "openai/gpt-oss-20b");
    const serialized = JSON.stringify(request);
    expect(request).toMatchObject({
      model: "openai/gpt-oss-20b",
      max_completion_tokens: 1024,
      reasoning_effort: "low",
      response_format: { type: "json_schema", json_schema: { strict: true } },
    });
    expect(serialized).toContain("Suggest a calm transition.");
    expect(serialized).not.toContain("camera");
    expect(
      extractChatCompletionReflection({
        choices: [{ message: { content: JSON.stringify(reflection) } }],
      }),
    ).toEqual(reflection);
    expect(extractChatCompletionReflection({ choices: [{ message: { content: '{"suggestions":[]}' } }] })).toBeNull();
  });

  it("keeps the first three suggestions when Groq returns more", () => {
    const suggestions = Array.from({ length: 5 }, (_, index) => ({
      title: `Option ${index + 1}`,
      detail: "Preview the next activity.",
    }));
    const content = JSON.stringify({ ...reflection, suggestions });
    expect(extractChatCompletionReflection({ choices: [{ message: { content } }] })).toEqual({
      ...reflection,
      suggestions: suggestions.slice(0, 3),
    });
  });

  it("parses structured responses and rejects malformed provider output", () => {
    expect(
      extractAgentReflection({
        output: [{ content: [{ type: "output_text", text: JSON.stringify(reflection) }] }],
      }),
    ).toEqual(reflection);
    expect(extractAgentReflection({ output: [{ content: [{ text: '{"suggestions":[]}' }] }] })).toBeNull();
    expect(extractAgentReflection({ output: [] })).toBeNull();
  });
});
