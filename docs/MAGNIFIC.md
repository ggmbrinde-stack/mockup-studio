# Magnific image tools (development checkpoint)

The React panel offers **Creative upscale** (2x/4x) and **Precision restoration** for a selected Illustrator image or artwork. The host exports a temporary PNG; a separate Node worker submits it to the documented Magnific API, polls the task and saves the image under `Documents\VectorizerBridge\magnific\results`. Placement uses the original document and bounds on a `Magnific` layer. The original artwork is left in place. This is separate from vectorizer.ai and its per-item batch queue.

## Free offline check

Open **Magnific image tools** and press **Test offline (free)**. The installed host launches the actual worker, which runs both production client modes with a disposable fake transport and test image. It checks serialization, response parsing and result writing without a network request, API key or credits. `node tools/test-magnific.cjs` additionally checks authorization failure, URL/HTTPS allowlists, size limits, timeout, output validation, host export and document identity. A passing offline check **cannot establish that Magnific credentials, billing, network access or an Illustrator placement work**.

## Real runs

Magnific's `x-magnific-api-key` is required for a real request. An administrator must make `MAGNIFIC_API_KEY` available to the Illustrator process **before Illustrator starts**; its child worker inherits it. Do not place the key in this repository, the panel, logs, launcher arguments, screenshots or documentation. Restart Illustrator only after saving documents and closing it yourself. The panel requires a second click on **Confirm paid run?** before exporting and submitting. API image operations use credits. Check your account's pricing and access before using a real run.

The client connects only to `https://api.magnific.com/v1/ai/image-upscaler` or `/image-upscaler-precision` with the standard TLS certificate check. Completed images may download only from the allowed Magnific/Freepik static hosts. It rejects redirects, oversized responses and unexpected output formats. Signed result URLs remain in worker memory and are not written to status files. No credential is sent to the image download host. Source PNGs and saved outputs remain in the runtime folder until the user removes them; they are not included in the repository or release package.

The exact response/output host and Illustrator placement still need a controlled paid test. If Magnific changes its API or result host, inspect its official documentation before updating the allowlist. A failed placement leaves the downloaded image in the results folder. There is no cancellation or resume control for an already submitted Magnific task in this version.

API references: https://docs.magnific.com/api-reference/image-upscaler-creative/post-image-upscaler and https://docs.magnific.com/api-reference/image-upscaler-precision/post-image-upscaler-precision .
