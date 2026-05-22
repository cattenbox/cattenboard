import { Languages } from 'lucide-react';
import type { Messages } from '../i18n';
import type { Language } from '../types';

type LanguageToggleProps = {
  language: Language;
  t: Messages;
  onLanguageChange: (language: Language) => void;
};

export function LanguageToggle({ language, t, onLanguageChange }: LanguageToggleProps) {
  const nextLanguage = language === 'zh' ? 'en' : 'zh';

  return (
    <button
      type="button"
      className="icon-button language-toggle"
      title={`${t.language}: ${language === 'zh' ? '中文' : 'English'}`}
      aria-label={t.language}
      onClick={() => onLanguageChange(nextLanguage)}
    >
      <Languages size={16} />
    </button>
  );
}
