# Model assistance for advanced tasks

Model assistance produces a draft attached to the request result. A reviewer can use the draft when preparing a question or assessing evidence. The contributor review and earnings decisions still use the task engine.

Apply the advanced migrations and provision the `model-assistance` Edge Function alongside the enterprise API. Configure `XUM_MODEL_PROVIDERS` in the Edge environment. Use a distinct provider name for each processing destination covered by a customer agreement.

```json
{
  "language-lab": {
    "kind": "gemini",
    "model": "<provisioned-model-id>",
    "capabilities": ["question_draft", "preliminary_review", "moderation"],
    "key_env": "GEMINI_API_KEY"
  },
  "annotation-lab": {
    "kind": "http",
    "address": "https://inference.example.org/xum/assist",
    "model": "<deployed-pipeline-version>",
    "capabilities": ["vision", "transcription", "similarity", "pose", "segmentation", "ocr"],
    "key_env": "ANNOTATION_LAB_TOKEN"
  }
}
```

The HTTP adapter sends a JSON object with `capability`, `model`, and `input`. Media requests also carry a private campaign input URL that expires in two minutes. The provider returns `{"result": ...}` with a JSON object or array. An inference service should advertise only capabilities it implements. API secrets belong in the named environment variables.

In the enterprise console, open **Model assistance**, choose the campaign, enter the configured provider name and permitted use, and record the data-processing agreement reference. The owner can revoke that permission there. The company or a XUM administrator can then request a draft by task ID. The gateway reads the permitted input from the saved campaign task and checks authorization before each provider request. For media work, upload an input to the campaign and select its private object path in the task draft.

Local checks use `node --test supabase/functions/model-assistance/handler.test.ts`. The database permission test runs against the disposable advanced schema and seed using `psql -v ON_ERROR_STOP=1 -f supabase/tests/advanced_model_authorization.sql`.
