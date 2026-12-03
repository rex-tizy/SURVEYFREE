import { SURVEY_PROVIDERS } from "./config.js";

export function getActiveSurveyProviders(customProviders = SURVEY_PROVIDERS) {
  return (customProviders || []).filter((p) => Boolean(p && p.enabled));
}

export function buildProviderLaunchUrl(provider, user = {}) {
  const template = String(provider?.urlTemplate || "").trim();
  if (!template) return "";

  const uid = encodeURIComponent(String(user?.uid || "").trim());
  const email = encodeURIComponent(String(user?.email || "").trim());
  const name = encodeURIComponent(String(user?.nama || "Member").trim());

  if (!uid) return "";

  return template
    .replace(/\{uid\}/g, uid)
    .replace(/\{user_id\}/g, uid)
    .replace(/\{email\}/g, email)
    .replace(/\{name\}/g, name)
    .replace(/\{username\}/g, name);
}
