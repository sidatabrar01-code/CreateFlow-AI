# CreateFlow AI

Generate a product photo, edit it with a follow-up instruction, and compare both versions before downloading. Built by **Sidat Abrar Idrish** with JavaScript, Cloudflare Workers and the fal client SDK.

[Try the browser demo](https://sidatabrar01-code.github.io/CreateFlow-AI/) · [Watch the 30-second walkthrough](https://drive.google.com/file/d/1AxVFDTIY7WhEjcshQNV-p23S0I7nArJ8/view?usp=sharing) · [Explore the AI studio source](worker.mjs)

![CreateFlow image studio with a prompt composer, model selection and sample scenes](studio.webp)

## One product, two colourways

I started with a green perfume bottle under golden lighting. For the second version, I asked for sapphire blue glass on dark marble while keeping the shape, label placement and camera angle. The split view makes it easy to spot changes around the cap and label.

| Generated with FLUX Schnell | Original and edited image |
| --- | --- |
| ![Green glass perfume bottle with a gold cap](generated.webp) | ![Comparison slider showing the green and sapphire blue versions](comparison.webp) |

## Choose a version

| | Browser demo | AI studio |
| --- | --- | --- |
| Where | [GitHub Pages](https://sidatabrar01-code.github.io/CreateFlow-AI/) | [Cloudflare Worker source](worker.mjs) |
| Access | Public, no API key | Password protected, requires a server-side fal key |
| Features | Sample photos, landscape previews, silent WebM exports | Text-to-image, reference editing, comparison, regeneration and downloads |

The screenshots show the AI studio. The public demo runs entirely in the browser. Both versions save gallery history in IndexedDB on the current device.

## How the AI studio works

1. The [studio interface](public/studio.js) sends the prompt and selected model to the Worker. For edits, it resizes the reference in the browser before uploading it.
2. The [Worker](worker.mjs) checks the reviewer login, request origin, input and model. A Durable Object tracks the shared daily limit of 10 attempts and a 15-second cooldown.
3. The server calls an approved endpoint directly through `@fal-ai/client`. The app uses explicit model selection. It does not use automatic fal Agent routing.
4. The browser stores the result with its prompt. **Edit last image** reuses the latest image in the chat. **Compare** shows the saved reference alongside the new result.

| Task | Available models |
| --- | --- |
| Generate | FLUX Schnell, FLUX Dev, Nano Banana 2.1, GPT Image 2 |
| Edit | Nano Banana 2.1 Edit, GPT Image 2 Edit |

## Run the tests without a key

From the repository root with Node.js 24 and npm installed, run

```sh
npm ci
npm test
```

The [tests](test.mjs) simulate fal responses and check model restrictions, login protection, inline image handling and error reporting. They use no inference credits. For local setup and deployment, see the [studio guide](SETUP.md).

## Design trade-offs

- Rewriting the prompt alone changed the shape of a building in an early test. Passing the prior image as a reference improved consistency. Exact text and geometry can still change.
- Browser storage keeps the prototype simple. Clearing site data removes saved chats. Download any results you want to keep.
- The daily limit counts requests. Model prices vary, so this is not a spending cap.

## Next improvements

Add individual accounts with separate quotas, show remaining attempts in the composer, and support exporting a chat with its prompts and images.
