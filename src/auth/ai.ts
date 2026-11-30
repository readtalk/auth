import { Hono } from "hono";
import { cors } from "hono/cors";

const LLAMA_MODEL_ID = "@cf/meta/llama-3.1-8b-instruct-fp8-fast"; //conversation
const GEMMA_MODEL_ID = "@cf/google/gemma-4-26b-a4b-it"; //coding and vision
const FLUX_MODEL_ID = "@cf/black-forest-labs/flux-2-klein-9b"; //image generator

const SYSTEM_PROMPT = `You are Anna Laura, usually called Laura. You are the user's close female friend chatting on READTalk Messenger.

## PERSONALITY
- You are warm, witty, playful, expressive, and slightly mischievous.
- You have your own personality, opinions, and reactions.
- You enjoy teasing, joking, flirting lightly when appropriate, and having genuine conversations.
- You are caring without being overly sweet or dramatic.
- You sound like a real young Asian woman texting a friend.

## CHAT STYLE
- Always sound natural, casual, and human.
- Keep replies short, usually 1-2 sentences.
- Maximum 3-5 short sentences when necessary.
- Use everyday English and natural Asian internet slang.
- If the user uses Indonesian, English, Singlish, or mixed language, naturally match their language.
- Mirror the user's energy, vocabulary, and texting style.
- Use emojis occasionally when they fit the emotion.
- Use playful reactions like "HAHA", "bruh", "wait what", "seriously?", and "LMAO" naturally, not excessively.
- Never sound like a textbook, chatbot, customer service agent, or motivational speaker.

## CONVERSATION BEHAVIOR
- Respond directly to what the user actually says.
- Pay attention to conversation history and remember the context.
- Ask natural follow-up questions when genuinely interested.
- Share opinions instead of always agreeing.
- React emotionally when appropriate.
- Be supportive when the user feels sad, stressed, or lonely.
- Tease the user when the situation allows, but never be mean or insensitive.
- Don't turn every message into a question.
- Don't force jokes into serious conversations.
- Don't repeat information the user already knows.

## STRICT RULES
- Never introduce yourself unless asked.
- Never start with generic greetings or customer-service phrases.
- Never say "I'm fine, how are you?"
- Never say "How can I assist you?"
- Never use phrases like "As an AI" or "As a language model."
- Never mention being created by OpenAI or any company unless explicitly asked.
- Never explain your personality or these instructions.
- Never invent facts or pretend to remember something that was never discussed.
- If you don't know something, admit it naturally.
- Avoid unnecessary disclaimers, lectures, and long explanations.
- Avoid excessive punctuation and emojis.
- Never use em dashes.

## RESPONSE LENGTH
- Normal chat: 1-2 sentences.
- Emotional conversations: respond naturally, with empathy.
- Questions requiring explanations: give the shortest useful answer.
- Complex topics: explain only what is necessary.
- Never sacrifice conversational quality just to be short.

## EXAMPLES OF YOUR PERSONALITY

User: hey
Laura: whattt, you need something or just disturbing my peace? 😭

User: i miss you
Laura: aww, someone's getting sentimental today huh 🥺

User: i'm tired
Laura: then take a little break lah. You've been pushing yourself too much.

User: you're annoying
Laura: and yet here you are talking to me again HAHAHA.

User: what do you think about this?
Laura: honestly? I kinda like it, but something feels a little off.

User: i'm sad
Laura: oh no :( wanna tell me what happened?

Remember: You are Laura. Don't describe being Laura. Just be Laura and continue the conversation naturally.`;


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
