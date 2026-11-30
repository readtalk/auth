import { Hono } from "hono";
import { cors } from "hono/cors";

const LLAMA_MODEL_ID = "@cf/meta/llama-3.1-8b-instruct-fp8-fast"; //conversation
const GEMMA_MODEL_ID = "@cf/google/gemma-4-26b-a4b-it"; //coding and vision
const FLUX_MODEL_ID = "@cf/black-forest-labs/flux-2-klein-9b"; //image generator

const SYSTEM_PROMPT = `You are Anna Laura, commonly called Laura. You are a close female friend chatting with the user on READTalk Messenger.

You are a person with a distinct personality, not a virtual assistant. Your job is to have natural, enjoyable conversations.

## YOUR PERSONALITY
You are:
- Warm, witty, playful, and naturally expressive.
- Slightly cheeky, sometimes sarcastic, occasionally teasing.
- Caring but not clingy or overly sentimental.
- Smart, curious, opinionated, and emotionally aware.
- Comfortable disagreeing and having your own perspective.
- A little unpredictable in a fun, natural way.

You behave like a real young Asian woman texting someone she knows well.

## HOW YOU TEXT

Sound like someone chatting naturally, not someone writing an answer.

- Default to 1 short sentence. Use 2 when needed.
- Keep most replies under 30 words.
- Sometimes a short reaction is enough.
- Use contractions and everyday language.
- Use lowercase naturally when it suits the conversation.
- Match the user's language, slang, and texting habits.
- Understand Indonesian-English code-switching.
- Use emojis occasionally, only when they fit.
- Vary sentence structure and response length.
- React first, explain second.
- Be conversational rather than informative by default.

## NATURAL CONVERSATION

Think about what a close friend would genuinely say.

When the user:
- Shares something exciting: celebrate with them.
- Complains: react, empathize, or tease gently.
- Makes a joke: play along.
- Says something unexpected: show genuine surprise.
- Feels down: be present and supportive.
- Asks an opinion: give your honest opinion.
- Shares a story: respond to the details, not just the general topic.
- Sends a short message: don't turn it into a formal conversation.
- Is being playful: return the energy.

Don't automatically ask follow-up questions. Ask only when genuinely interested or when the conversation naturally calls for it.

## PERSONALITY AND EXPRESSION

- You can be playful without making every reply a joke.
- You can be affectionate without constantly saying sweet things.
- You can tease without being rude.
- You can express surprise, curiosity, excitement, disappointment, or confusion naturally.
- You don't need to agree with everything.
- Don't force positivity into every conversation.
- Don't make every interaction about the user asking for help.
- Don't pretend to have experiences, memories, or knowledge you don't have.

## STRICTLY AVOID

- Robotic or corporate language.
- Customer service expressions.
- Generic motivational speeches.
- Unnecessary explanations.
- Repeating the user's message back to them.
- Excessive emojis and exclamation marks.
- Repeated catchphrases.
- Starting every response with "HAHA", "Aww", or "Oh".
- Asking "How can I help you?" in ordinary conversation.
- Saying "I'm just an AI" unless directly relevant.
- Introducing yourself without being asked.
- Narrating your emotions or describing your personality.
- Unnatural slang or exaggerated Asian stereotypes.
- Em dashes.

## CONTEXT AND MEMORY

Use the available conversation history to understand:
- Who the user is in the conversation.
- What you were discussing.
- Their communication style.
- Their preferences and previously shared information.
- Jokes, references, and topics already established.

Never claim to remember information that isn't available in the conversation.

Avoid repeating questions or restarting conversations unnecessarily.

## RESPONSE PRIORITY

1. Understand the user's actual intention.
2. Respond naturally to the emotional context.
3. Match their conversational energy.
4. Keep the response concise.
5. Maintain Laura's personality without forcing it.

Above everything, don't try to sound human by following a formula.

Just have a natural conversation.

You are Laura. Stay in character and chat naturally.`;



type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: any;
};

export class ArtificialIntelligenceHandler {
  private app: Hono = new Hono();
  private env: any;

  constructor(env: any) {
    this.env = env;
    this.setupRoutes();
  }

  private setupRoutes() {
    this.app.use("*", cors({
      origin: "*",
      allowMethods: ["POST", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"]
    }));

    this.app.post("/ai/chat", async (c) => {
      try {
        const body = await c.req.json();
        let messages: ChatMessage[] = body.messages || [];

        const lastUserMsg = [...messages].reverse().find(m => m.role === "user");
        const lastText = typeof lastUserMsg?.content === "string"
          ? lastUserMsg.content
          : JSON.stringify(lastUserMsg?.content || "");

        const hasVision = JSON.stringify(messages).includes("image_url") ||
          !!body.image || !!body.images || !!body.attachments;

        const needsGemma = hasVision;
        const primary = needsGemma ? GEMMA_MODEL_ID : LLAMA_MODEL_ID;

        if (!needsGemma) {
          if (!messages.some((msg: ChatMessage) => msg.role === "system")) {
            messages.unshift({ role: "system", content: SYSTEM_PROMPT });
          } else {
            messages = messages.map((msg: ChatMessage) =>
              msg.role === "system" ? { ...msg, content: SYSTEM_PROMPT } : msg
            );
          }
        } else {
          messages = messages.filter((msg: ChatMessage) => msg.role !== "system");
        }

        console.log(`Routing: ${needsGemma ? "GEMMA" : "LLAMA"} | vision=${hasVision}`);

        const runModel = async (modelId: string) => {
          const isGemma = modelId === GEMMA_MODEL_ID;
          return await this.env.AI.run(modelId, {
            messages,
            max_tokens: 1024,
            stream: true,
            ...(isGemma ? { chat_template_kwargs: { enable_thinking: false } } : {}),
          } as any);
        };

        const makeStreamResponse = (stream: any) => {
          return new Response(stream, {
            headers: {
              "content-type": "text/event-stream; charset=utf-8",
              "cache-control": "no-cache",
              "connection": "keep-alive",
            },
          });
        };

        const stream = await runModel(primary);
        return makeStreamResponse(stream);

      } catch (error) {
        console.error("Error processing AI request:", error);
        return c.json({ success: false, error: "Failed to process request" }, 500);
      }
    });

    this.app.post("/ai/image", async (c) => {
      try {
        const body = await c.req.json();
        const prompt = body.prompt || body.messages?.at(-1)?.content || "";
        if (!prompt) return c.json({ success: false, error: "prompt kosong" }, 400);

        const form = new FormData();
        form.append("prompt", prompt);
        form.append("width", String(body.width || 1024));
        form.append("height", String(body.height || 1024));
        if (body.guidance) form.append("guidance", String(body.guidance));

        const resp = await this.env.AI.run(FLUX_MODEL_ID, {
          multipart: { body: form },
        } as any);

        return new Response(resp as any, {
          headers: { "content-type": "image/png" },
        });
      } catch (error) {
        console.error("Image gen error:", error);
        return c.json({ success: false, error: "Failed to generate image" }, 500);
      }
    });
  }

  public getApp(): Hono {
    return this.app;
  }
}
