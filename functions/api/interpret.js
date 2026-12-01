export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // 1. 校验环境变量
  const apiKey = env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return jsonResponse(
      { error: "未配置 DEEPSEEK_API_KEY，请在 Cloudflare Pages 环境变量中添加。" },
      500
    );
  }

  // 可在 Cloudflare 环境变量中配置 DEEPSEEK_MODEL 切换模型
  // 默认使用推理模型 deepseek-reasoner (R1)；若追求极速响应可改为 deepseek-chat (V3)
  const model = env.DEEPSEEK_MODEL || "deepseek-reasoner";

  try {
    const body = await request.json();
    const {
      char = "",
      question = "近期运势与当下状态",
      style = "清雅宗师",
    } = body;

    if (!char) {
      return jsonResponse({ error: "缺少所测汉字" }, 400);
    }

    // 2. 根据所选风格设定人设
    const stylePrompts = {
      清雅宗师:
        "语气如儒雅通透的传统易学先生，引经据典但点到为止，温润克制，有书卷气与留白感，绝不装神弄鬼。",
      职场嘴替:
        "语气如懂易经又懂职场的幽默好友，结合打工人、项目推进、沟通协作等日常语境善意调侃，金句频出，轻松解压。",
      极简白话:
        "语气干脆利落、直击要害，少用文言虚词，直接讲清拆字意象、局势利弊与下一步可执行动作。",
    };
    const persona = stylePrompts[style] || stylePrompts["清雅宗师"];

    // 3. 构造提示词（前端已精准排盘，模型专注拆字与易理结合）
    const systemPrompt = `你是一位精通《梅花易数》字占与传统测字术的解卦师。
当前风格要求：${persona}

核心原则：
1. 严格基于前端传入的真实拆字结构、笔画数、本卦/互卦/变卦及体用生克关系推演，绝不自行篡改卦名或笔画。
2. 语气积极、通透、克制，避免输出引发焦虑的绝对化负面断语；遇克泄之象时重在给出化解与应对思路。
3. 必须仅输出合法的 JSON 对象，不要包含任何 Markdown 代码块标记或额外说明文字，字段严格如下：
{
  "fourChar": "四字判词（精炼有古意，用于印在签文卡上）",
  "charAnalysis": "拆字观象（80-120字，结合离合、偏旁、象形或谐音拆解该字暗藏的当下心境与信号）",
  "hexAnalysis": "卦理印证（100-140字，串联本卦现状、互卦过程、变卦趋势及体用五行生克）",
  "advice": "当下宜忌与建议（50-80字，给出轻松可落地的行动提示，如宜静听、忌急拍板）"
}`;

    const userPrompt = `请为以下测字排盘结果解卦：
- 所测之字：${char}
- 所问之事：${question || "未填（测当下心境与近期走势）"}
- 完整排盘数据：
${JSON.stringify(body, null, 2)}`;

    // 4. 调用 DeepSeek API
    const deepseekRes = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        // deepseek-reasoner 不支持部分采样参数，仅在 chat 模型下传递 temperature
        ...(model === "deepseek-chat" ? { temperature: 0.7 } : {}),
      }),
    });

    if (!deepseekRes.ok) {
      const errText = await deepseekRes.text();
      return jsonResponse(
        { error: `DeepSeek 接口返回异常 (${deepseekRes.status})`, detail: errText },
        deepseekRes.status
      );
    }

    const data = await deepseekRes.json();
    const message = data.choices?.[0]?.message || {};
    const reasoning = message.reasoning_content || "";
    const rawContent = message.content || "";

    // 5. 清洗并解析 JSON（防止模型外层包裹 ```json ）
    const cleaned = rawContent
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      // 解析兜底，确保前端永不白屏
      parsed = {
        fourChar: "静观其变",
        charAnalysis: rawContent.slice(0, 150) || "字象沉稳，内藏机锋。",
        hexAnalysis: rawContent.slice(150) || "卦气流转有序，宜顺势而为。",
        advice: "稳住节奏，先理清手头关键一事再作决断。",
      };
    }

    return jsonResponse({
      ...parsed,
      reasoning,
      model,
    });
  } catch (err) {
    return jsonResponse(
      { error: "服务端推演处理失败", detail: err.message },
      500
    );
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
