import React from "react";
import { Heart } from "lucide-react";
import { useTranslation } from "../../i18n";

// 設定頁的「關於」分頁
export function AboutTab({ appVersion }) {
  const { t } = useTranslation();
  return (
            <div className="space-y-4 max-w-xl">
              {/* 專案 */}
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-5 text-center">
                <img
                  src="./icon.png"
                  alt={t('settings.aboutTab.logoAlt')}
                  className="w-20 h-20 mx-auto mb-3 rounded-2xl shadow-md"
                  draggable="false"
                />
                <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 brand-title">
                  {t('appName')} <span className="text-base font-normal text-gray-400">{t('settings.aboutTab.brandSub')}</span>
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t('settings.aboutTab.tagline')}</p>
                <p className="text-[11px] text-gray-400 mt-2">{appVersion ? `v${appVersion} · ` : ''}Apache License 2.0</p>
              </div>

              {/* 作者 */}
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-5">
                <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">{t('settings.aboutTab.authorTitle')}</h3>
                <p className="text-sm text-gray-600 dark:text-gray-400">{t('settings.aboutTab.authorPrefix')}<strong>{t('settings.aboutTab.authorName')}</strong>{t('settings.aboutTab.authorSuffix')}</p>
                <a href="https://github.com/Jeffrey0117/SpeakSlow" target="_blank" rel="noreferrer"
                   className="inline-block text-xs text-blue-500 hover:underline mt-2">
                  GitHub · Jeffrey0117/speakslow
                </a>
              </div>

              {/* 致謝 */}
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 p-5">
                <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-3 flex items-center gap-1.5">
                  <Heart className="w-4 h-4 text-red-400" /> {t('settings.aboutTab.acknowledgements')}
                </h3>
                <ul className="text-xs text-gray-600 dark:text-gray-400 space-y-2 leading-relaxed">
                  <li>• <a href="https://github.com/yan5xu/ququ" target="_blank" rel="noreferrer" className="text-blue-500 hover:underline">ququ (yan5xu)</a> — {t('settings.aboutTab.ackQuqu')}</li>
                  <li>• <a href="https://github.com/k2-fsa/sherpa-onnx" target="_blank" rel="noreferrer" className="text-blue-500 hover:underline">sherpa-onnx (k2-fsa)</a> — {t('settings.aboutTab.ackSherpa')}</li>
                  <li>• <a href="https://wisprflow.ai/" target="_blank" rel="noreferrer" className="text-blue-500 hover:underline">Wispr Flow</a> — {t('settings.aboutTab.ackWispr')}</li>
                </ul>
              </div>
            </div>
  );
}
