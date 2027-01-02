import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import { ContactPage } from "./ContactPage";
import { CookiesPage } from "./CookiesPage";
import { PricingPage } from "./PricingPage";
import { PrivacyPage } from "./PrivacyPage";
import { RefundPage } from "./RefundPage";
import ScriptToStoryboardPage from "./ScriptToStoryboardPage";
import ScriptToShotListPage from "./ScriptToShotListPage";
import StoryboardMakerPage from "./StoryboardMakerPage";
import TextToStoryboardPage from "./TextToStoryboardPage";
import { TermsPage } from "./TermsPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/script-to-storyboard/": ScriptToStoryboardPage,
  "/script-to-shot-list/": ScriptToShotListPage,
  "/storyboard-maker/": StoryboardMakerPage,
  "/terms/": TermsPage,
  "/text-to-storyboard/": TextToStoryboardPage,
};

