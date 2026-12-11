# Hollow Crown

A local-first dark fantasy RPG companion. GitHub contains the app, not the latest playthrough.

## Campaign memory (v0.16)

Each accepted played turn saves three things together: the original narrative and action, validated current character/quest state, and a structured event with the changes and durable facts. Journal → Campaign memory searches facts and the full in-save transcript. Each DM call includes the current state, recent turns, prioritized facts (including deadlines), and relevant excerpts retrieved from older turns. It does not send the entire campaign every time or guarantee the model will recall every detail.

Current totals come from validated values. Known gains or costs with an unknown starting total are kept on record rather than treated as zero or used to invent an absolute total. The player can still correct the current stats in Gear. A failed or malformed turn is not committed; retry after reviewing the error. The read-only refresh only changes choices and does not advance gameplay.

## Existing saves

Export a backup before updating or changing devices. On the first successful played turn, v0.16 checks for a specific legacy currency parsing error. It reconciles only a corroborated, contiguous chain whose opening value still equals the stored balance and has no later recorded edit to that currency. It does not infer changes from prose alone. The original transcript, images, notes and inventory are retained, and unspecified prior stats stay unknown. If the evidence doesn't match, review the record rather than automatically replacing the balance.

Local storage, JSON export/import, and the existing authenticated Cloudflare save route retain the campaign fields. No new service or Worker rollout is needed for these changes. Cloud synchronization still depends on loading/creating a cloud save and the existing deployment being healthy. An export remains useful before a long session or switching devices, especially if the browser is approaching its storage limit.

## Tests

```sh
node --test campaign-tracker.test.cjs campaign-app.test.cjs
```

The app integration test runs the actual Play, refresh and Journal handlers with a lightweight DOM and a stub DM, using a synthetic old save. It does not make live provider requests, touch anyone's save, or verify the deployed Cloudflare/Gemini setup.
