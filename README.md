# CreateFlow AI studio

Run these commands from the studio directory with Node.js 24. Use your own fal credentials and Cloudflare account. Live requests can incur charges.

## Local development

Run `npm ci` and `npm test`. Create a private `.dev.vars` file in this directory with the two names below and replace both placeholders.

```text
FAL_KEY=<your-own-key>
REVIEW_PASSWORD=<unique-random-password>
```

Choose a unique ASCII password of at least 20 characters. Keep the file out of version control. Run `npx wrangler dev` and open the local URL. Sign in as `reviewer` with the password you chose. Use a private browser window and close it after use.

## Deploy

Choose a unique Worker name in wrangler.json for your own deployment. Check your account before publishing. Run each command separately. Enter secret values only at the prompts.

```sh
npx wrangler login
npx wrangler whoami
npx wrangler deploy --dry-run
npx wrangler deploy
npx wrangler secret put REVIEW_PASSWORD
npx wrangler secret put FAL_KEY
```

The Worker stays locked until review access is configured. Never put secret values in the public directory, screenshots or command arguments.

## Review flow

1. Select FLUX Schnell. Try “Black ceramic perfume bottle on dark slate, golden rim light, soft studio shadows.” Generate once.
2. Wait 15 seconds. Select Edit last image and request “Change the cap to brushed silver. Preserve the bottle and lighting.” Apply edit once. This sends a reduced reference and instruction to fal.
3. Open Compare and drag the slider. Open Gallery, reopen the chat and download a result.
4. Alternatively use Reference to attach a JPEG, WebP or PNG up to 5 MB. Add detail is a local suggestion. Samples are labeled and local. Non-square generation uses center crops.

## Implementation and limits

The Worker authenticates page and API access with HTTP Basic over HTTPS. Authenticated users share one 10-attempt daily cap resetting at midnight UTC and a 15-second cooldown. Failed requests can consume a slot. This cap does not guarantee a dollar budget. Model prices differ. Monitor available credit. The SDK transport allows one generation request per operation. A failed download can follow successful paid inference. Check history before retrying.

The server uses @fal-ai/client and direct client.run calls. It does not use automatic fal Agent routing. Exact model selection is enforced on the server. The generation choices are fal-ai/flux/schnell, fal-ai/flux/dev, google/nano-banana-2.1 and openai/gpt-image-2. Editing uses google/nano-banana-2.1/edit or openai/gpt-image-2/edit. GPT Image uses low quality to conserve credit. No video endpoints. The Worker requests inline images with sync_mode. Inline outputs are unavailable in fal history. Save important results locally. A fallback accepts fal.media image URLs. The app stores chat history in IndexedDB on the current device. Deleting one image does not erase reference copies in later edits.

