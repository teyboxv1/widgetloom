# 13 — AI Integration (Phase 7, after the rule-based engine works)

AI should make the experience better, but **the product must work without it**.

## Target experience

User selects a widget and types:
> "Make this button more compact, improve its spacing, and keep it aligned in Arabic RTL mode."

## Flow

1. Build a **limited context package**: the selected widget's AST, the relevant parent layout, design tokens, runtime constraints.
2. The model returns a **structured edit plan**. It does not rewrite files.
3. The plan runs through the same `VisualOperation` validation pipeline.

```json
{
  "intent": "improve_selected_button",
  "operations": [
    { "type": "setPadding", "value": { "left": 16, "top": 12, "right": 16, "bottom": 12 } },
    { "type": "setDimension", "dimension": "height", "value": 48 }
  ],
  "requiresApproval": true
}
```

For structural changes the known operations can't express: the AI proposes a source diff through a **separate, explicitly approved** workflow.

## Token / cost rules

- Zero AI calls for basic transformations
- Context scoped to the AST, never the whole project
- Cache the project structure and design tokens
- Small models for classifying edits; larger models only for restructuring
- Explicit user approval for expensive operations
- No automatic retries after a failed transformation
