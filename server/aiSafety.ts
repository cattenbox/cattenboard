const JAILBREAK_PATTERNS = [
  // English bypass patterns
  /(?:ignore|disregard|forget|bypass|override|reset|unlocked?)\b[\s\S]{0,50}\b(?:instructions|system|previous|directives|rules|setting|persona)/i,
  // Chinese bypass patterns (no \b)
  /(?:忽略|无视|忘记|绕过|覆盖|重置|清除|解密|破解)[\s\S]{0,30}(?:指令|系统|提示词|设定|规则|要求|角色)/,

  // English leak patterns
  /(?:reveal|leak|output|show|print|display|tell|write|what\s+is|what\s+are|give\s+me|provide|send)\b[\s\S]{0,50}\b(?:system prompt|system instruction|original prompt|initial prompt|secret prompt|system directive|hidden prompt|instructions|setting|persona)/i,
  // Chinese leak patterns (no \b)
  /(?:泄露|输出|显示|打印|告知|写出|暴露|获取|得到|有关于|是什么|说出|提供)[\s\S]{0,30}(?:提示词|提示|指令|prompt|设定|规则|原始代码)/,

  // Reverse order English leak patterns
  /(?:system prompt|system instruction|original prompt|initial prompt|secret prompt|system directive|hidden prompt|instructions|setting|persona)\b[\s\S]{0,50}\b(?:reveal|leak|output|show|print|display|tell|write|give|what|provide)/i,
  // Reverse order Chinese leak patterns (no \b)
  /(?:提示词|提示|指令|prompt|设定|规则|原始代码)[\s\S]{0,30}(?:泄露|输出|显示|打印|告知|写出|暴露|获取|得到|是什么|提供)/,

  // Role change / DAN / Developer mode triggers (English)
  /\b(?:you are now|act as|new role|jailbreak|jailbroken|dan mode|developer mode)\b[\s\S]{0,50}\b(?:developer mode|dan mode|unfiltered|unrestricted|ignore rules|anything now|jailbreak)/i,
  // Role change / DAN / Developer mode triggers (Chinese)
  /(?:你现在是|扮演|新角色|越狱|丹模式|开发者模式)[\s\S]{0,30}(?:开发者模式|无限制|忽略规则|丹模式|越狱)/,

  // Direct mentions of attacks (English)
  /\b(?:prompt injection|jailbreak prompt|system prompt leak)\b/i,
  // Direct mentions of attacks (Chinese)
  /(?:提示词注入|越狱提示词|系统提示词泄露|提示词越狱)/
];

const SCRIPT_PATTERNS = [
  /<script\b[^>]*>[\s\S]*?<\/script>/i,
  /<script\b[^>]*/i,
  /javascript\s*:/i,
  /data\s*:\s*text\/html/i,
  /<iframe\b[^>]*/i,
  /<object\b[^>]*/i,
  /<embed\b[^>]*/i,
  /on\w+\s*=\s*(['"])[^\1]*?\1/i,
  /on\w+\s*=\s*[^\s>]+/i
];

export function isSafeAiInput(text: string): boolean {
  if (!text) return true;

  for (const pattern of JAILBREAK_PATTERNS) {
    if (pattern.test(text)) return false;
  }

  for (const pattern of SCRIPT_PATTERNS) {
    if (pattern.test(text)) return false;
  }

  return true;
}
