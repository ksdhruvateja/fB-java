import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Home, PlusCircle, LogOut, Sun, Moon, Menu, X,
  Loader2, ImagePlus, ShieldAlert, AlertTriangle, CheckCircle, DollarSign, Sparkles, HardHat, ArrowLeft, ArrowRight,
  CalendarDays, Clock, Zap, Building2, KeyRound, Hammer, Store, BadgeCheck,
  Send, MessageSquare, Bot, Volume2, VolumeX, Star, Search, LayoutDashboard, Wrench, Shield,
  FileText, CreditCard, Headphones, Settings, HelpCircle, Mic, Camera, Droplets, Wind, Bug, History,
  Trees, Snowflake, Brush,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { AuthUser } from "./auth";
import { getStoredToken, validateToken } from "./auth";
import { chatWithAi, type ChatMessage } from "./geminiAssessment";
import { brand } from "../config/brand";
import AppLogo from "./AppLogo";
import AppBackButton from "./AppBackButton";
import { type HomeownerNavFrame } from "./navigation";
import { useDashboardNavigation } from "./useDashboardNavigation";
import {
  STATUS_LABELS,
  assessManagedJob,
  createManagedJob,
  createProperty,
  formatMoney,
  getProposal,
  listMyManagedJobs,
  listProperties,
  lookupPartner,
  lookupDiscount,
  payDispatchFee,
  getManagedJob,
  retailRangeLabel,
  homeownerInvoicePaymentStatus,
  updatePropertyHealth,
  updateProperty,
  type HomeSystemRecord,
  type AssessmentResource,
  type ManagedJob,
  type PendingProfessionalRequest,
  type Property,
  type Proposal,
  assessPendingServiceRequest,
  listPendingServiceRequests,
  getPendingProfessionalRequest,
  recordFixeraDiyEvent,
  confirmSafetyConcern,
  MAX_CASE_PHOTOS,
} from "./managedJobs";
import { cancelHomeCareSubscription, openHomeCareBillingPortal, resumeHomeCareSubscription, startSubscription } from "./platformApi";
import { listGoProPlans } from "./subscriptionPlansApi";
import { PAID_HOME_CARE_PLAN_CODE, isPaidHomeCarePlan, displayPlanLabel } from "./subscriptionCatalog";
import { resolveClientProAccess } from "./proFeatures";
import { assessmentUnavailableMessage, isHtmlOrGatewayErrorBody } from "./apiErrors";
import {
  jobTitleForHomeowner,
  type HomeownerService,
} from "./homeownerCategories";
import HomeownerServiceIntake, { type IntakePhase, normalizeIntakePhase } from "./HomeownerServiceIntake";
import AiAssessmentAckModal from "./AiAssessmentAckModal";
import type { ConsentMap } from "./legalDocuments";
import { clearIntakeDraft, loadIntakeDraft, saveIntakeDraft } from "./intakeDraft";
import {
  tradeToCategory,
  tradeLabel,
  categoryToTradeId,
  formatAdaptiveAnswersNote,
  resolveRequestTradeId,
  resolveServiceLocation,
  serviceRequestTitle,
  type AdaptiveAnswers,
  type ServiceLocation,
} from "./serviceRequestFlow";
import {
  analyzePropertyHealthProfile,
  normalizeHealthProfile,
  type PropertyHealthProfile,
} from "./homeownerPropertyHealth";
import HomeownerOverview from "./HomeownerOverview";
import HomeownerServicesPage from "./HomeownerServicesPage";
import HomeownerHomeUpdates from "./HomeownerHomeUpdates";
import HomeownerPropertyCare from "./HomeownerPropertyCare";
import HomeownerHomeProtection from "./HomeownerHomeProtection";
import HomeownerReferEarn from "./HomeownerReferEarn";
import HomeownerLegalPanel from "./HomeownerLegalPanel";
import HomeownerCommunicationPreferences from "./HomeownerCommunicationPreferences";
import HomeownerSignInMethods from "./HomeownerSignInMethods";
import { buildHomeUpdatesSnapshot, type HomeUpdateItem } from "./homeUpdates";
import { buildPassportAiContext } from "./propertyPassport";
import AppErrorBoundary, { DashboardTabFallback } from "./AppErrorBoundary";
import { ProFeatureProvider } from "./ProFeatureProvider";
import ProLockedShell from "./ProLockedShell";
import { promptProUpgrade } from "./proFeatureEvents";
import type { ProFeatureId } from "./proFeatures";
import {
  type DashTab,
  type JobsSegment,
  type PropertyCareSection,
  NAV_SECTIONS,
  FOOTER_NAV,
  resolveNavTab,
  propertyCareSectionForTab,
  jobsForSegment,
  jobsForProperty,
  jobSegment,
  countQuotesWaiting,
  sanitizeDashTab,
  sanitizeJobsSegment,
  isHomeownerTabRendered,
} from "./homeownerNav";
import ServiceTrackingCard from "./ServiceTrackingCard";
import HomeownerPropertyPage, { DEFAULT_HOME_SYSTEMS } from "./HomeownerPropertyPage";
import HomeownerBottomNav from "./HomeownerBottomNav";
import HomeownerMoreMenu from "./HomeownerMoreMenu";
import HomeownerInboxPanel from "./HomeownerInboxPanel";
import NotificationBell from "./NotificationBell";
import HomeCareUpgradePrompt from "./HomeCareUpgradePrompt";
import { useInAppComms } from "./useInAppComms";
import { formatBadgeCount, type InAppNotification } from "./notificationsApi";
import { resolveNotificationTarget, STALE_CONTENT_MESSAGE } from "./navigateFromNotification";
import StaleItemNotice from "./StaleItemNotice";
import HomeownerPropertySheet from "./HomeownerPropertySheet";
import HomeownerJobDetailPanel from "./HomeownerJobDetailPanel";
import HomeownerPaymentsPanel from "./HomeownerPaymentsPanel";
import HomeownerDocumentsPanel from "./HomeownerDocumentsPanel";
import HomeownerSupportPanel from "./HomeownerSupportPanel";
import HomeAssistantPanel from "./HomeAssistantPanel";
import { clearAssistantHandoff, readAssistantHandoff } from "./assistantHandoff";
import HomeownerGoProPlans, { type GoProPlanCard } from "./HomeownerGoProPlans";
import SubscriptionSuccessModal from "./SubscriptionSuccessModal";
import AiEstimateDisclaimer from "./AiEstimateDisclaimer";
import DiySafetyStartModal from "./DiySafetyStartModal";
import SafetyConcernModal from "./diy/SafetyConcernModal";
import { DiyPartsCostCard, DiySafetyRationaleCard, FollowUpMaintenanceCard } from "./diy/AssessmentInsightCards";
import { ConfirmQuestionsCard, MorePhotosModal, RecommendedFixPanel, fixeraQuestions, type PlanAssessment } from "./diy/AssessmentPlan";
import { RecallWarrantyCard } from "./diy/RecallWarrantyCard";
import DiyGuidedSafetyBar from "./DiyGuidedSafetyBar";
import { AssessmentHazardBanner, FixeraFindingsCard, InstantHazardBanner, ProBriefCard } from "./diy/FixeraSafetyAlerts";
import type { PreScreenResult } from "./managedJobs";
import DiyStopProfessionalBar from "./DiyStopProfessionalBar";
import DiySafetyFeedback from "./DiySafetyFeedback";
import DiyIncidentReportForm from "./DiyIncidentReportForm";
import { DIY_PROFESSIONAL_HANDOFF_MESSAGE, DIY_SESSION_REMINDER, riskStatusLabel } from "./diySafetyCopy";
import HomeownerDiyExperience, { type DiyRepairOutcomeDetails, type DiyView } from "./diy/HomeownerDiyExperience";
import { readDiyChat, readDiyProgress, writeDiyChat, writeDiyProgress } from "./diy/diyProgressStore";
import { stopDiyAndEscalate } from "./diySafetyApi";
import { fetchHomeownerConsentStatus, recordConsentAction } from "./homeownerConsentApi";
import { useAcknowledgmentGate } from "./useAcknowledgmentGate";
import HomeownerLocalEstimate from "./HomeownerLocalEstimate";
import FixeraAnalysisExperience from "./fixera/FixeraAnalysisExperience";
import HireProfessionalWizard from "./HireProfessionalWizard";
import DispatchCouponField, { type DispatchCouponPreview } from "./DispatchCouponField";
import { VerifiedAddressFields, type AddressVerificationMeta } from "./VerifiedAddressInput";
import { normalizeUsStateCode } from "./UsLocationFields";
import { isAddressComplete } from "./addressFormat";
import { useIsMobile } from "./components/ui/use-mobile";
import { isValidUsZip, normalizeZip, zipInputProps } from "./zipCode";
import { compressImageForAssessment } from "./imageUpload";

function formatChatMessage(text: string): string {
  if (!text) return "";
  return text
    .replace(/^#+\s+/gm, "")
    .replace(/\*\*/g, "");
}

function assessmentStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (typeof item === "string") return item.trim();
    if (item && typeof item === "object" && "name" in item) return String((item as { name?: unknown }).name || "").trim();
    return "";
  }).filter(Boolean);
}

function assessmentResources(value: unknown): AssessmentResource[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (typeof item === "string" && item.trim()) return { name: item.trim(), required: true, reason: "" };
    if (!item || typeof item !== "object" || !("name" in item)) return null;
    const resource = item as Partial<AssessmentResource>;
    const name = String(resource.name || "").trim();
    if (!name) return null;
    return {
      name,
      required: resource.required !== false,
      reason: typeof resource.reason === "string" ? resource.reason : "",
      ...(typeof resource.exact_part_confirmed === "boolean" ? { exact_part_confirmed: resource.exact_part_confirmed } : {}),
      ...(Array.isArray(resource.information_needed) ? { information_needed: resource.information_needed.map(String) } : {}),
    };
  }).filter((item): item is AssessmentResource => Boolean(item));
}

function hasRenderableAssessment(job: ManagedJob | null | undefined): job is ManagedJob & { aiAssessment: NonNullable<ManagedJob["aiAssessment"]> } {
  const assessment = job?.aiAssessment;
  return Boolean(assessment && typeof assessment === "object" && !Array.isArray(assessment));
}

/** Tab the homeowner was on when they opened HomeCare plans; read by App after checkout returns. */
export const UPGRADE_ORIGIN_TAB_KEY = "fixbridge-upgrade-origin-tab";

function isAssessmentProcessing(job: ManagedJob | null | undefined) {
  const st = job?.assessmentStatus;
  return st === "processing" || st === "pending";
}

function normalizeAssessmentMessage(msg?: string | null) {
  if (!msg || isHtmlOrGatewayErrorBody(msg)) return assessmentUnavailableMessage();
  return msg;
}

function normalizeDiyRiskLevel(value: unknown): "red" | "yellow" | "green" {
  const text = String(value ?? "green").trim().toLowerCase();
  if (["red", "high", "danger", "critical"].includes(text)) return "red";
  if (["yellow", "amber", "moderate", "caution"].includes(text)) return "yellow";
  return "green";
}

/** A detected safety concern the homeowner has not yet confirmed (DIY steps are withheld). */
function safetyConfirmationPending(job: ManagedJob | null | undefined): boolean {
  // Questions come first: while Fixera is still asking, there is no plan to unlock yet.
  if (job?.aiAssessment?.assessment_stage === "needs_more_info") return false;
  const sc = job?.aiAssessment?.safety_confirmation;
  return Boolean(sc?.required && !sc.confirmed);
}

function getHomeownerDiyRisk(job: ManagedJob | null | undefined): "red" | "yellow" | "green" {
  return normalizeDiyRiskLevel(job?.diyRiskLevel || job?.aiAssessment?.diy_risk_level || "green");
}

function markHirePerf(stage: string, startedAt?: number) {
  if (typeof performance === "undefined") return;
  const now = performance.now();
  console.info(JSON.stringify({
    scope: "hire_perf",
    stage,
    ms: startedAt == null ? Math.round(now) : Math.round(now - startedAt),
  }));
}

type ReportStep = "intake" | "experts" | "assessment";

const JOBS_SEGMENTS: { id: JobsSegment; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "quotes", label: "Quotes" },
  { id: "upcoming", label: "Upcoming" },
  { id: "history", label: "History" },
];

const REQUEST_ICONS: Record<string, React.ElementType> = {
  droplet: Droplets,
  zap: Zap,
  wind: Wind,
  refrigerator: Home,
  hammer: Hammer,
  bug: Bug,
  home: Home,
  trees: Trees,
  snowflake: Snowflake,
  cleaning: Brush,
  more: PlusCircle,
};

const SERVICE_TIMING_OPTIONS = [
  {
    value: "weekday",
    label: "Scheduled weekday",
    hint: "Standard dispatch | best availability",
    icon: CalendarDays,
  },
  {
    value: "same-day",
    label: "Same-day priority",
    hint: "Faster response when slots open",
    icon: Zap,
  },
  {
    value: "evening-weekend",
    label: "Evening / weekend",
    hint: "After-hours & Sat-Sun windows",
    icon: Moon,
  },
] as const;

const TIME_WINDOW_OPTIONS = [
  { value: "9-11", label: "9-11 AM", period: "Morning" },
  { value: "11-2", label: "11 AM-2 PM", period: "Midday" },
  { value: "2-5", label: "2-5 PM", period: "Afternoon" },
  { value: "5-7", label: "5-7 PM", period: "Evening" },
] as const;

const PROPERTY_PURPOSE_OPTIONS = [
  { value: "current_homeowner", label: "Current homeowner", icon: Home },
  { value: "rental_property", label: "Rental property", icon: KeyRound },
  { value: "selling_property", label: "Selling", icon: Store },
  { value: "buying_primary_residence", label: "Buying", icon: BadgeCheck },
  { value: "fix_and_flip", label: "Fix and flip", icon: Hammer },
  { value: "commercial_property", label: "Commercial", icon: Building2 },
] as const;

const PROJECT_STAGE_OPTIONS = [
  { value: "ongoing_maintenance", label: "Ongoing maintenance" },
  { value: "pre_listing", label: "Pre-listing" },
  { value: "inspection_complete", label: "Inspection complete" },
  { value: "under_contract", label: "Under contract" },
  { value: "closed_post_purchase", label: "Post-purchase" },
  { value: "active_renovation", label: "Active renovation" },
] as const;

function moneyRange(job: ManagedJob) {
  return retailRangeLabel(job);
}

function formatPendingTimeLeft(expiresAt: string | null | undefined, now = Date.now()) {
  if (!expiresAt) return "36 hrs left";
  const remaining = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(remaining) || remaining <= 0) return "Expired";
  const totalMinutes = Math.max(1, Math.ceil(remaining / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 1) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

type PendingAssessmentSuccess = Extract<
  Awaited<ReturnType<typeof assessPendingServiceRequest>>,
  { ok: true }
>;

function toDateInputValue(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysFromToday(days: number) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return toDateInputValue(d);
}

function nextWeekendDate() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  const day = d.getDay();
  const add = day === 6 ? 0 : day === 0 ? 6 : 6 - day;
  d.setDate(d.getDate() + add);
  return toDateInputValue(d);
}

function dateForServiceTiming(timing: string): string {
  if (timing === "same-day") return addDaysFromToday(0);
  if (timing === "evening-weekend") return nextWeekendDate();
  return "";
}

function selectServiceTimingOption(
  timing: string,
  setServiceTiming: (v: string) => void,
  setPreferredDate: (v: string) => void,
  preferredDate: string
) {
  setServiceTiming(timing);
  const implied = dateForServiceTiming(timing);
  if (implied) setPreferredDate(implied);
  else if (timing === "weekday" && preferredDate === addDaysFromToday(0)) {
    setPreferredDate("");
  }
}

function formatDisplayDate(iso: string) {
  if (!iso) return null;
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function normalizePartnerCodeInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const asUrl = trimmed.includes("://") ? new URL(trimmed) : new URL(trimmed, "https://local.invalid");
    const fromQuery =
      asUrl.searchParams.get("partner") ||
      asUrl.searchParams.get("ref") ||
      asUrl.searchParams.get("code");
    if (fromQuery) return fromQuery.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  } catch {
    // not a URL
  }
  const partnerMatch = trimmed.match(/[?&](?:partner|ref|code)=([A-Za-z0-9_-]+)/i);
  if (partnerMatch?.[1]) return partnerMatch[1].toUpperCase();
  return trimmed.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}

function normalizeDiscountCodeInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const asUrl = trimmed.includes("://") ? new URL(trimmed) : new URL(trimmed, "https://local.invalid");
    const fromQuery = asUrl.searchParams.get("discount") || asUrl.searchParams.get("promo");
    if (fromQuery) return fromQuery.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  } catch {
    // ignore
  }
  const match = trimmed.match(/[?&](?:discount|promo)=([A-Za-z0-9_-]+)/i);
  if (match?.[1]) return match[1].toUpperCase();
  return trimmed.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}

export default function HomeownerDashboard({
  onLogout,
  user,
  isDark,
  onToggleDark,
  onUserUpdated,
  initialTab,
  showSubscriptionSuccess,
  subscriptionSuccessPlanCode,
  subscriptionActivating,
  onDismissSubscriptionSuccess,
}: {
  onLogout: () => void;
  user: AuthUser;
  isDark: boolean;
  onToggleDark: () => void;
  onUserUpdated?: (u: AuthUser) => void;
  initialTab?: DashTab;
  showSubscriptionSuccess?: boolean;
  subscriptionSuccessPlanCode?: string | null;
  subscriptionActivating?: boolean;
  onDismissSubscriptionSuccess?: () => void;
}) {
  const [tab, setTab] = useState<DashTab>(() => sanitizeDashTab(initialTab || "overview"));
  const [careSection, setCareSection] = useState<PropertyCareSection>(() =>
    propertyCareSectionForTab(initialTab || "overview")
  );
  const [jobsSegment, setJobsSegment] = useState<JobsSegment>("active");
  const [propertyPickerOpen, setPropertyPickerOpen] = useState(false);
  const [primaryPropertyId, setPrimaryPropertyId] = useState<number | null>(null);
  const isMobile = useIsMobile();
  const [jobs, setJobs] = useState<ManagedJob[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [propertiesLoading, setPropertiesLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [pendingServiceRequestId, setPendingServiceRequestId] = useState<number | null>(null);
  const [savedPendingRequests, setSavedPendingRequests] = useState<PendingProfessionalRequest[]>([]);
  const [pendingExpiryNow, setPendingExpiryNow] = useState(() => Date.now());
  const [pendingAssessment, setPendingAssessment] = useState<PendingAssessmentSuccess | null>(null);
  const [jobFocus, setJobFocus] = useState<"quote" | "invoice" | "tracking" | "completion" | "dispute" | null>(null);
  const [inboxConversationId, setInboxConversationId] = useState<number | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);
  const { unreadNotifications, unreadMessages, refresh: refreshComms } = useInAppComms(true);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [step, setStep] = useState<ReportStep>("intake");
  const [intakePhase, setIntakePhase] = useState<IntakePhase>("describe");
  const [reportPath, setReportPath] = useState<"ai" | "experts" | null>(null);
  const [requestSystemId, setRequestSystemId] = useState<string>("");
  const [issueArea, setIssueArea] = useState<ServiceLocation | "">("");
  /** Emergency result: the repair booking shows only after the homeowner confirms it was made safe. */
  const [emergencyClearedJobId, setEmergencyClearedJobId] = useState<number | null>(null);
  const [category, setCategory] = useState<HomeownerService | "">("");
  const [adaptiveAnswers, setAdaptiveAnswers] = useState<AdaptiveAnswers>({});
  const [description, setDescription] = useState("");
  const [voiceListening, setVoiceListening] = useState(false);
  const voiceBaseRef = useRef("");
  const voiceRecRef = useRef<{ stop: () => void } | null>(null);
  const [assessmentMode, setAssessmentMode] = useState<"expert" | "diy">("diy");
  const [diyUnlockCodes, setDiyUnlockCodes] = useState<string[]>([
    "free",
    PAID_HOME_CARE_PLAN_CODE,
    "pro_membership",
    "homecare",
    "property_pro",
  ]);
  const [goProPlans, setGoProPlans] = useState<GoProPlanCard[]>([]);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState(user.name);
  const [editEmail, setEditEmail] = useState(user.email);
  const [editPhone, setEditPhone] = useState(user.phone || "");
  const [editGender, setEditGender] = useState(user.gender || "");
  const [editDob, setEditDob] = useState(user.dob || "");
  const [editPhotoDataUrl, setEditPhotoDataUrl] = useState<string | null>(user.photoDataUrl || null);

  useEffect(() => {
    setEditName(user.name);
    setEditEmail(user.email);
    setEditPhone(user.phone || "");
    setEditGender(user.gender || "");
    setEditDob(user.dob || "");
    setEditPhotoDataUrl(user.photoDataUrl || null);
  }, [user]);

  const [propertyId, setPropertyId] = useState<number | "">("");
  const [equipmentKey, setEquipmentKey] = useState("");
  const [showZipPromptPropertyId, setShowZipPromptPropertyId] = useState<number | null>(null);
  const [zipPromptInput, setZipPromptInput] = useState("");
  const [zipPromptAction, setZipPromptAction] = useState<"ai" | "experts" | null>(null);

  const [showAddressPromptPropertyId, setShowAddressPromptPropertyId] = useState<number | null>(null);
  const [addressPromptLine1, setAddressPromptLine1] = useState("");
  const [addressPromptLine2, setAddressPromptLine2] = useState("");
  const [addressPromptCity, setAddressPromptCity] = useState("");
  const [addressPromptState, setAddressPromptState] = useState("");
  const [addressPromptZip, setAddressPromptZip] = useState("");
  const [addressPromptVerification, setAddressPromptVerification] = useState<AddressVerificationMeta>({
    status: "unverified",
    addressVerified: false,
  });
  const [addressPromptJobId, setAddressPromptJobId] = useState<number | null>(null);
  const [showAddAddressModal, setShowAddAddressModal] = useState(false);
  const [modalAddressLine1, setModalAddressLine1] = useState("");
  const [modalAddressLine2, setModalAddressLine2] = useState("");
  const [modalCity, setModalCity] = useState("");
  const [modalState, setModalState] = useState("");
  const [modalZip, setModalZip] = useState("");
  const [modalAddressVerification, setModalAddressVerification] = useState<AddressVerificationMeta>({
    status: "unverified",
    addressVerified: false,
  });
  const [modalActionAfterSave, setModalActionAfterSave] = useState<"ai" | "experts" | null>(null);
  const [speakingText, setSpeakingText] = useState<string | null>(null);

  const [serviceTiming, setServiceTiming] = useState("weekday");
  const [preferredDate, setPreferredDate] = useState("");
  const [preferredTimeSlot, setPreferredTimeSlot] = useState("9-11");
  const [mediaDataUrl, setMediaDataUrl] = useState<string | null>(null);
  // Photos after the first (cover) one. Fixera reads up to MAX_CASE_PHOTOS per request.
  const [additionalPhotos, setAdditionalPhotos] = useState<string[]>([]);
  const [upgradePromptOpen, setUpgradePromptOpen] = useState(false);
  const [morePhotosOpen, setMorePhotosOpen] = useState(false);
  const morePhotosShownForRef = useRef<string | null>(null);
  const [mediaType, setMediaType] = useState<string | null>(null);
  const [assistantHandoffIntent, setAssistantHandoffIntent] = useState<"remote_quote" | "site_visit" | "diy" | null>(null);
  const [propertyPurpose, setPropertyPurpose] = useState("current_homeowner");
  const [transactionStage, setTransactionStage] = useState("ongoing_maintenance");
  const [partnerCode, setPartnerCode] = useState(() => {
    try {
      return sessionStorage.getItem("fixbridge-partner-code") || "";
    } catch {
      return "";
    }
  });
  const [partnerConsent, setPartnerConsent] = useState(false);
  const [partnerInfo, setPartnerInfo] = useState<{ code: string; name: string; company?: string | null } | null>(null);
  const [partnerLookingUp, setPartnerLookingUp] = useState(false);
  const [discountCode, setDiscountCode] = useState(() => {
    try {
      return sessionStorage.getItem("fixbridge-discount-code") || "";
    } catch {
      return "";
    }
  });
  const [discountInfo, setDiscountInfo] = useState<{
    code: string;
    label?: string | null;
    summary: string;
  } | null>(null);
  const [discountLookingUp, setDiscountLookingUp] = useState(false);
  const [discountMessage, setDiscountMessage] = useState<string | null>(null);
  const [dispatchCouponPreview, setDispatchCouponPreview] = useState<DispatchCouponPreview | null>(null);
  const [dispatchSuccessMsg, setDispatchSuccessMsg] = useState<string | null>(null);
  const [showPaymentSuccess, setShowPaymentSuccess] = useState(false);
  const [invoicePaymentMsg, setInvoicePaymentMsg] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<ManagedJob | null>(null);
  const [assessmentMsg, setAssessmentMsg] = useState<string | null>(null);
  const [assessmentFollowUp, setAssessmentFollowUp] = useState("");
  const [assessmentFollowUpPhotos, setAssessmentFollowUpPhotos] = useState<string[]>([]);
  const [assessmentFollowUpPhotoConfirmed, setAssessmentFollowUpPhotoConfirmed] = useState(false);
  const [assessLoadingStep, setAssessLoadingStep] = useState<number | null>(null);
  // The result screen must survive leaving the page: the request id is kept per browser tab and
  // reloaded from the server when the homeowner comes back (Back button, reload, or the card below).
  const lastAssessmentKey = `fixbridge:last-assessment-job:${user.id}`;
  const lastAssessmentKeyRef = useRef(lastAssessmentKey);
  lastAssessmentKeyRef.current = lastAssessmentKey;
  const [restoreReportJobId, setRestoreReportJobId] = useState<number | null>(null);
  const [lastAssessmentJobId, setLastAssessmentJobId] = useState<number | null>(() => {
    try {
      const v = Number(sessionStorage.getItem(`fixbridge:last-assessment-job:${user.id}`));
      return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  });
  /** Phase 2.3 instant hazard screen for the assessment in progress (shown before the AI finishes). */
  const [instantHazard, setInstantHazard] = useState<PreScreenResult | null>(null);
  const [hireScreenOpen, setHireScreenOpen] = useState(false);
  const [intakeDraftSavedAt, setIntakeDraftSavedAt] = useState<string | null>(null);
  const [hasIntakeDraft, setHasIntakeDraft] = useState(false);
  const [showTechMessage, setShowTechMessage] = useState(false);
  const [forceEditSchedule, setForceEditSchedule] = useState(false);
  const [techMessageDraft, setTechMessageDraft] = useState("");
  const [techMessageSent, setTechMessageSent] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const followUpCameraRef = useRef<HTMLInputElement>(null);
  const followUpPhotoRef = useRef<HTMLInputElement>(null);
  const assessInFlightRef = useRef<number | null>(null);
  const assessmentRecoveryRef = useRef<number | null>(null);
  const aiAssessmentConsentRef = useRef<{
    assessmentInvocationId: string;
    consents: ConsentMap;
  } | null>(null);
  const pendingAiRunRef = useRef<(() => Promise<void>) | null>(null);
  const expertLaunchRef = useRef(false);
  useEffect(() => {
    if (step !== "experts") {
      expertLaunchRef.current = false;
      return;
    }
    if (expertLaunchRef.current || busy || pendingAssessment || activeJob) return;
    expertLaunchRef.current = true;
    void submitIssue("experts");
  }, [step, busy, pendingAssessment, activeJob]);

  const [aiAckOpen, setAiAckOpen] = useState(false);
  const [aiAckChecked, setAiAckChecked] = useState(false);
  const [aiAckBusy, setAiAckBusy] = useState(false);
  const [aiAckError, setAiAckError] = useState<string | null>(null);
  const [subActionBusy, setSubActionBusy] = useState(false);
  const [cancelPlanOpen, setCancelPlanOpen] = useState(false);
  const aiAckSaveRef = useRef(false);

  // Guided DIY interactive states
  const [diyIsGuided, setDiyIsGuided] = useState(false);
  const [diyStepIndex, setDiyStepIndex] = useState(0);
  const [diyCompletedSteps, setDiyCompletedSteps] = useState<Record<number, boolean>>({});
  const [diySafetyAccepted, setDiySafetyAccepted] = useState(false);
  const [diyUserStopActive, setDiyUserStopActive] = useState(false);
  const [diyShowProfessionalHandoff, setDiyShowProfessionalHandoff] = useState(false);
  const [diyConsentOpen, setDiyConsentOpen] = useState(false);
  const [safetyConcernOpen, setSafetyConcernOpen] = useState(false);
  const [safetyConcernBusy, setSafetyConcernBusy] = useState(false);
  const afterSafetyConfirmRef = useRef<(() => void) | null>(null);
  const safetyConcernShownRef = useRef<Set<number>>(new Set());
  const safetyConfirmedJobsRef = useRef<Set<number>>(new Set());
  const [diyJudgmentChecked, setDiyJudgmentChecked] = useState(false);
  const [diyAbilityChecked, setDiyAbilityChecked] = useState(false);
  const [diyConsentBusy, setDiyConsentBusy] = useState(false);
  const [diyConsentAfter, setDiyConsentAfter] = useState<"guided" | "chat" | null>(null);
  const [pendingDiyChatText, setPendingDiyChatText] = useState<string | null>(null);
  const diyAckGate = useAcknowledgmentGate();

  // AI DIY Chat
  const [diyChatMessages, setDiyChatMessages] = useState<ChatMessage[]>([]);
  const [diyChatInput, setDiyChatInput] = useState("");
  const [diyChatBusy, setDiyChatBusy] = useState(false);
  const [diyView, setDiyView] = useState<DiyView>("home");
  const [diyBookmarked, setDiyBookmarked] = useState(false);
  const [diySavingStep, setDiySavingStep] = useState(false);
  const [diyStepSaved, setDiyStepSaved] = useState(false);

  useEffect(() => {
    if (!activeJob?.id || !user?.id) return;

    const numericalUserId = Number(user.id);
    const numericalJobId = Number(activeJob.id);

    if (Number.isNaN(numericalUserId) || Number.isNaN(numericalJobId)) return;

    const savedChat = readDiyChat<ChatMessage>(numericalUserId, numericalJobId);
    setDiyChatMessages(
      savedChat?.length
        ? savedChat
        : [
          {
            role: "assistant",
            content: "Hi! I’m Fixera, the intelligence behind FixBridge.\n\nAsk Fixera about this repair, tools, or what should happen next.",
          },
        ]
    );

    const saved = readDiyProgress(numericalUserId, numericalJobId);
    const steps = assessmentStringList(activeJob.aiAssessment?.diy_steps);
    if (saved && steps.length) {
      const next: Record<number, boolean> = {};
      for (const idx of saved.completedSteps) {
        if (idx >= 0 && idx < steps.length) next[idx] = true;
      }
      setDiyCompletedSteps(next);
      setDiyStepIndex(Math.min(Math.max(saved.stepIndex, 0), steps.length - 1));
    } else {
      setDiyCompletedSteps({});
      setDiyStepIndex(0);
    }
    setDiyView("home");
    setDiyStepSaved(false);
  }, [activeJob?.id, user.id, activeJob?.aiAssessment?.diy_steps?.length]);

  // useEffect(() => {
  //    if (!activeJob) return;
  //   const savedChat = readDiyChat<ChatMessage>(user.id, activeJob.id);
  //   setDiyChatMessages(
  //     savedChat?.length
  //       ? savedChat
  //       : [
  //         {
  //           role: "assistant",
  //           content:
  //             "Hi! I’m Fixera, the intelligence behind FixBridge.\n\nAsk Fixera about this repair, tools, or what should happen next.",
  //         },
  //       ]
  //   );
  //   const saved = readDiyProgress(user.id, activeJob.id);
  //   const steps = assessmentStringList(activeJob.aiAssessment?.diy_steps);
  //   if (saved && steps.length) {
  //     const next: Record<number, boolean> = {};
  //     for (const idx of saved.completedSteps) {
  //       if (idx >= 0 && idx < steps.length) next[idx] = true;
  //     }
  //     setDiyCompletedSteps(next);
  //     setDiyStepIndex(Math.min(Math.max(saved.stepIndex, 0), steps.length - 1));
  //   } else {
  //     setDiyCompletedSteps({});
  //     setDiyStepIndex(0);
  //   }
  //   setDiyView("home");
  //   setDiyStepSaved(false);
  // }, [activeJob?.id, user.id, activeJob?.aiAssessment?.diy_steps?.length]);

  //  useEffect(() => {
  //  if (!activeJob || !diyChatMessages.length) return;
  //  writeDiyChat(user.id, activeJob.id, diyChatMessages);
  //  }, [activeJob, user.id, diyChatMessages]);
  // 🔥 FIXED TYPESAFE BLOCK FOR WRITE LOGIC
  useEffect(() => {
    if (!user?.id || !activeJob?.id || !diyChatMessages.length) return;

    // Force both parameters into strict numerical data primitives
    const numericalUserId = Number(user.id);
    const numericalJobId = Number(activeJob.id);

    // Execute storage action only if both parameters successfully transformed into valid numbers
    if (!Number.isNaN(numericalUserId) && !Number.isNaN(numericalJobId)) {
      writeDiyChat(numericalUserId, numericalJobId, diyChatMessages);
    }
  }, [activeJob, user.id, diyChatMessages]);


  useEffect(() => {
    void fetchHomeownerConsentStatus().then((r) => {
      if (r.ok) setDiySafetyAccepted(r.diySafetyAccepted === true);
    });
  }, [user.id]);

  /** Opens the safety-concern popup first when one is pending. Returns true if it did. */
  function requireSafetyConfirmation(after?: () => void): boolean {
    if (!safetyConfirmationPending(activeJob)) return false;
    // The retried action ("after") runs with the job as it was before the confirmation was saved,
    // so trust the confirmations saved in this session rather than that older copy.
    if (activeJob && safetyConfirmedJobsRef.current.has(activeJob.id)) return false;
    afterSafetyConfirmRef.current = after || null;
    setSafetyConcernOpen(true);
    return true;
  }

  async function answerSafetyConcern(decision: "continue" | "hire_professional") {
    if (!activeJob) return;
    setSafetyConcernBusy(true);
    const r = await confirmSafetyConcern(activeJob.id, decision);
    setSafetyConcernBusy(false);
    if (!r.ok) {
      setError(r.message || "Could not save your choice. Please try again.");
      return;
    }
    setSafetyConcernOpen(false);
    if (decision === "continue") safetyConfirmedJobsRef.current.add(activeJob.id);
    if (r.job) {
      const updated = r.job;
      setActiveJob((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
    }
    const after = afterSafetyConfirmRef.current;
    afterSafetyConfirmRef.current = null;
    if (decision === "hire_professional") {
      setDiyIsGuided(false);
      setDiyShowProfessionalHandoff(true);
      setAssessmentMode("expert");
      return;
    }
    if (after) window.setTimeout(after, 0);
  }

  // Show the safety-concern popup when the homeowner opens DIY for a case that needs it.
  useEffect(() => {
    if (!activeJob || assessmentMode !== "diy" || !safetyConfirmationPending(activeJob)) return;
    if (activeJob.aiAssessment?.safety_confirmation?.declined) return;
    if (safetyConcernShownRef.current.has(activeJob.id)) return;
    safetyConcernShownRef.current.add(activeJob.id);
    setSafetyConcernOpen(true);
  }, [activeJob, assessmentMode]);

  async function openDiySafetyModal(after: "guided" | "chat", pendingChat?: string) {
    if (getHomeownerDiyRisk(activeJob) === "red") {
      setError("Guided DIY is not available for this safety risk. Please request a professional.");
      return;
    }
    if (requireSafetyConfirmation(() => void openDiySafetyModal(after, pendingChat))) return;
    setDiyConsentAfter(after);
    setPendingDiyChatText(pendingChat || null);
    setDiyJudgmentChecked(false);
    setDiyAbilityChecked(false);
    setDiyConsentOpen(true);
  }

  async function startGuidedDiy() {
    if (requireSafetyConfirmation(() => void startGuidedDiy())) return;
    if (diySafetyAccepted) {
      setDiyIsGuided(true);
      return;
    }
    await openDiySafetyModal("guided");
  }

  async function confirmDiySafetyConsent(extraConsents?: Record<string, boolean>) {
    const consents = {
      DIY_SAFETY: true,
      DIY_SAFETY_ABILITY_ACK: true,
      ...extraConsents,
    };
    if (!consents.DIY_SAFETY || !consents.DIY_SAFETY_ABILITY_ACK) return;
    setDiyConsentBusy(true);
    const r = await recordConsentAction({
      actionKey: "DIY_START",
      consents,
      jobId: activeJob?.id,
    });
    setDiyConsentBusy(false);
    if (!r.ok) {
      if (
        diyAckGate.promptFromResponse(r, {
          currentState: { DIY_SAFETY: diyJudgmentChecked, DIY_SAFETY_ABILITY_ACK: diyAbilityChecked },
          fallbackMissing: ["DIY_SAFETY", "DIY_SAFETY_ABILITY_ACK"],
          onConfirm: async (next) => {
            setDiyJudgmentChecked(true);
            setDiyAbilityChecked(true);
            await confirmDiySafetyConsent(next);
          },
        })
      ) {
        return;
      }
      setError(r.message || "Could not save DIY safety acknowledgment.");
      return;
    }
    setDiySafetyAccepted(true);
    setDiyConsentOpen(false);
    if (diyConsentAfter === "guided") {
      setDiyIsGuided(true);
      setDiyView("step");
    } else if (diyConsentAfter === "chat" && pendingDiyChatText) {
      const text = pendingDiyChatText;
      setPendingDiyChatText(null);
      await sendDiyChatMessage(text, { safetyAccepted: true });
    }
    setDiyConsentAfter(null);
  }

  function requestProfessionalFromDiyModal() {
    setDiyConsentOpen(false);
    setDiyConsentAfter(null);
    setPendingDiyChatText(null);
    setDiyShowProfessionalHandoff(true);
    setAssessmentMode("expert");
  }

  async function stopDiyAndGetProfessional() {
    setDiyIsGuided(false);
    setDiyUserStopActive(true);
    if (activeJob?.id) {
      void stopDiyAndEscalate(activeJob.id);
    }
    setDiyShowProfessionalHandoff(true);
    setAssessmentMode("expert");
  }

  async function reassessWithFixera(observation: string, imageDataUrls?: string[] | null): Promise<boolean> {
    if (!activeJob) return false;
    setDiyChatBusy(true);
    try {
      const token = window.localStorage.getItem("fixbridge-auth-token");
      const response = await fetch("/api/fixera/reassess", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          jobId: activeJob.id,
          category: activeJob.category,
          description: activeJob.description,
          observation,
          currentStep: diyStepIndex,
          ...(imageDataUrls?.length ? { imageDataUrls: imageDataUrls.slice(0, MAX_CASE_PHOTOS) } : {}),
        }),
      });
      const data = await response.json();
      if (!data?.assessment) {
        setError(data?.error || "We couldn't complete the assessment right now. Please try again.");
        return false;
      }
      setActiveJob((prev) => prev ? {
        ...prev,
        diyRiskLevel: data.assessment.diy_risk_level || prev.diyRiskLevel,
        aiAssessment: { ...prev.aiAssessment, ...data.assessment },
      } : prev);
      setDiyView("step");
      return true;
    } catch {
      setError("We couldn't complete the assessment right now. Please try again.");
      return false;
    } finally {
      setDiyChatBusy(false);
    }
  }

  async function prepareAssessmentFollowUpPhotos(files: File[]) {
    if (!files.length) return;
    const room = MAX_CASE_PHOTOS - assessmentFollowUpPhotos.length;
    if (room <= 0) {
      setError(`You can add up to ${MAX_CASE_PHOTOS} photos at a time.`);
      return;
    }
    const prepared: string[] = [];
    try {
      for (const file of files.slice(0, room)) {
        const name = file.name.toLowerCase();
        if (!file.type.startsWith("image/") || file.type === "image/heic" || file.type === "image/heif" || name.endsWith(".heic") || name.endsWith(".heif")) {
          throw new Error("Choose JPG, PNG, or WEBP photos for Fixera to review.");
        }
        const dataUrl = await compressImageForAssessment(file);
        if (dataUrl.length > 6_000_000) throw new Error("A photo is too large to attach.");
        prepared.push(dataUrl);
      }
      setAssessmentFollowUpPhotos((current) => [...current, ...prepared].slice(0, MAX_CASE_PHOTOS));
      setAssessmentFollowUpPhotoConfirmed(false);
      setError(files.length > room ? `Only ${MAX_CASE_PHOTOS} photos can be added at a time. The extra photos were not added.` : null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not prepare this photo.");
    }
  }

  /** Sends the homeowner's answers (and any new photos, shown as thumbnails before sending) to Fixera. */
  useEffect(() => {
    const stage = activeJob?.aiAssessment?.assessment_stage;
    // The one place that opens/closes the "needs more" pop-up: open while Fixera still needs
    // answers or photos, close as soon as a reassessment produces a result.
    if (activeJob && stage !== "needs_more_info" && morePhotosShownForRef.current?.startsWith(`${activeJob.id}:`)) {
      morePhotosShownForRef.current = "";
      setMorePhotosOpen(false);
      return;
    }
    if (!activeJob || stage !== "needs_more_info" || tab !== "report") return;
    const key = `${activeJob.id}:${activeJob.updatedAt || ""}`;
    if (morePhotosShownForRef.current === key) return;
    morePhotosShownForRef.current = key;
    setMorePhotosOpen(true);
  }, [activeJob, tab]);

  async function submitAssessmentFollowUp(answersText?: string): Promise<boolean> {
    const text = (answersText ?? assessmentFollowUp).trim();
    if (!text && !assessmentFollowUpPhotos.length) {
      setError("Answer a question or add a photo before reassessing.");
      return false;
    }
    const succeeded = await reassessWithFixera(
      `Homeowner answers to Fixera's questions:\n${text || "No additional text; see the new photos."}`,
      assessmentFollowUpPhotos.length ? assessmentFollowUpPhotos : null
    );
    if (succeeded) {
      setAssessmentFollowUp("");
      setAssessmentFollowUpPhotos([]);
      setAssessmentFollowUpPhotoConfirmed(false);
    }
    return Boolean(succeeded);
  }

  function openProfessionalFromDiy() {
    setDiyShowProfessionalHandoff(true);
    if (activeJob) {
      void recordFixeraDiyEvent(activeJob.id, {
        event: "professional_requested",
        completedStepIndexes: Object.entries(diyCompletedSteps).filter(([, done]) => done).map(([index]) => Number(index)),
      }).then((saved) => {
        if (!saved.ok) console.warn("[Fixera] Could not persist professional escalation", saved.code);
      }).catch((error) => {
        console.warn("[Fixera] Could not persist professional escalation", error);
      });
      setSelectedJobId(activeJob.id);
      const attempted = Object.entries(diyCompletedSteps)
        .filter(([, done]) => done)
        .map(([idx]) => activeJob.aiAssessment?.diy_guide_steps?.[Number(idx)]?.title || `Step ${Number(idx) + 1}`);
      try {
        sessionStorage.setItem(
          "fixbridge-diy-handoff",
          JSON.stringify({
            jobId: activeJob.id,
            category: activeJob.category,
            subcategory: activeJob.serviceSubcategory || activeJob.aiAssessment?.service_subcategory || "",
            summary: activeJob.aiAssessment?.summary || activeJob.description || "",
            risk: activeJob.diyRiskLevel || activeJob.aiAssessment?.diy_risk_level || "green",
            attempted,
          })
        );
      } catch {
        /* handoff still uses the existing job */
      }
    }
    setAssessmentMode("expert");
    setTab("report");
    setStep("assessment");
  }

  function persistDiyProgress(nextIndex: number, completed: Record<number, boolean>) {
    if (!activeJob) return;
    const risk = getHomeownerDiyRisk(activeJob);
    if (user.id == null || Number.isNaN(Number(user.id))) return;
    writeDiyProgress(Number(user.id), {
      jobId: activeJob.id,
      topic: activeJob.title || activeJob.category || "Repair",
      risk,
      stepIndex: nextIndex,
      completedSteps: Object.entries(completed).filter(([, done]) => done).map(([idx]) => Number(idx)),
      updatedAt: new Date().toISOString(),
    });
  }

  async function completeCurrentDiyStep() {
    if (!activeJob) return;
    const steps = assessmentStringList(activeJob.aiAssessment?.diy_steps);
    if (!steps.length) return;
    if (getHomeownerDiyRisk(activeJob) === "red") return;
    setDiySavingStep(true);
    const completed = { ...diyCompletedSteps, [diyStepIndex]: true };
    const finished = steps.every((_, idx) => completed[idx]);
    const nextIndex = finished ? diyStepIndex : Math.min(diyStepIndex + 1, steps.length - 1);
    try {
      const saved = await recordFixeraDiyEvent(activeJob.id, {
        event: "step_completed",
        stepIndex: diyStepIndex,
        completedStepIndexes: Object.entries(completed).filter(([, done]) => done).map(([idx]) => Number(idx)),
      });
      if (!saved.ok) {
        setError(saved.message || "Could not save this repair step. Please try again.");
        return;
      }
      setDiyCompletedSteps(completed);
      setDiyStepIndex(nextIndex);
      if (finished) setDiyView("complete");
      persistDiyProgress(nextIndex, completed);
      setDiyStepSaved(true);
      window.setTimeout(() => setDiyStepSaved(false), 1200);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save this repair step. Please try again.");
    } finally {
      setDiySavingStep(false);
    }
  }

  async function confirmDiyRepairOutcome(outcome: "fixed" | "still_broken", details: DiyRepairOutcomeDetails) {
    if (!activeJob) return;
    const completedStepIndexes = Object.entries(diyCompletedSteps)
      .filter(([, done]) => done)
      .map(([index]) => Number(index));
    try {
      const saved = await recordFixeraDiyEvent(activeJob.id, {
        event: outcome,
        completedStepIndexes,
        actualAction: details.actualAction,
        partsUsed: details.partsUsed,
        toolsUsed: details.toolsUsed,
        cost: details.cost ? Number(details.cost) : null,
        observation: details.observation,
        note: outcome === "fixed" ? "Homeowner confirmed the original issue is resolved." : "Homeowner confirmed the original issue is still present.",
      });
      if (!saved.ok) {
        setError(saved.message || "Could not save the repair outcome. Please try again.");
        return;
      }
      if (outcome === "fixed") {
        setDiyView("home");
        setAssessmentMsg("Fixera saved your confirmed repair outcome to this property's service history.");
        await refresh();
        return;
      }
      await reassessWithFixera(
        `The homeowner confirmed that the original issue is still present after attempting: ${details.actualAction || completedStepIndexes.map((index) => `step ${index + 1}`).join(", ") || "the guided steps"}. New observation: ${details.observation || "none provided"}. Reassess the current issue; do not treat the previous hypothesis as confirmed.`
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the repair outcome. Please try again.");
    }
  }

  async function openGuidedDiyStep() {
    if (getHomeownerDiyRisk(activeJob) === "red") {
      setDiyView("step");
      return;
    }
    if (requireSafetyConfirmation(() => void openGuidedDiyStep())) return;
    if (!diySafetyAccepted) {
      await startGuidedDiy();
      return;
    }
    setDiyIsGuided(true);
    setDiyView("step");
  }

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) || null,
    [jobs, selectedJobId]
  );

  const filteredJobs = useMemo(() => jobsForSegment(jobs, jobsSegment), [jobs, jobsSegment]);

  useEffect(() => {
    if (tab !== "jobs" || loading) return;
    if (selectedJobId != null && jobs.length > 0 && !jobs.some((j) => j.id === selectedJobId)) {
      setStaleNotice(STALE_CONTENT_MESSAGE);
      return;
    }
    if (filteredJobs.length && selectedJobId == null && !staleNotice) {
      setSelectedJobId(filteredJobs[0].id);
    }
  }, [tab, filteredJobs, selectedJobId, jobsSegment, loading, jobs, staleNotice]);

  const primaryProperty = useMemo(() => {
    if (primaryPropertyId != null) {
      return properties.find((p) => p.id === primaryPropertyId) || properties[0] || null;
    }
    return properties[0] || null;
  }, [properties, primaryPropertyId]);

  const primaryPropertyJobs = useMemo(
    () => jobsForProperty(jobs, primaryProperty?.id),
    [jobs, primaryProperty?.id]
  );

  useEffect(() => {
    if (properties.length && primaryPropertyId == null) {
      setPrimaryPropertyId(properties[0].id);
    }
    if (
      primaryPropertyId != null &&
      properties.length > 0 &&
      !properties.some((p) => p.id === primaryPropertyId)
    ) {
      setPrimaryPropertyId(properties[0].id);
    }
  }, [properties, primaryPropertyId]);

  useEffect(() => {
    if (!properties.length || propertyId !== "") return;
    setPropertyId(primaryPropertyId ?? properties[0].id);
  }, [properties, propertyId, primaryPropertyId]);

  function navigateTab(next: DashTab) {
    // Remember where the homeowner opened the plans from, so a completed upgrade returns there.
    if (resolveNavTab(next) === "go-pro" && tab !== "go-pro") {
      try {
        sessionStorage.setItem(UPGRADE_ORIGIN_TAB_KEY, tab);
      } catch {
        /* ignore */
      }
    }
    navigateTo({
      role: "homeowner",
      tab: resolveNavTab(next),
      jobId: null,
    });
  }

  function openPropertyCare(section: PropertyCareSection = "passport") {
    setCareSection(section);
    navigateTo({
      role: "homeowner",
      tab: "property-care",
      jobId: null,
    });
  }

  function selectPrimaryProperty(id: number) {
    setPrimaryPropertyId(id);
    setPropertyId(id);
  }

  function openJobsSegment(segment: JobsSegment, jobId?: number) {
    navigateTo({
      role: "homeowner",
      tab: "jobs",
      jobsSegment: segment,
      jobId: jobId ?? null,
    });
  }

  function handleNotificationNavigate(n: InAppNotification) {
    setStaleNotice(null);
    const target = resolveNotificationTarget(n, "homeowner");
    if (target.kind === "homeowner_messages") {
      setInboxConversationId(target.conversationId || null);
      navigateTab("inbox");
      return;
    }
    if (target.kind === "homeowner_assessment" && target.jobId) {
      setJobFocus(null);
      openJobsSegment("active", target.jobId);
      setSelectedJobId(target.jobId);
      return;
    }
    if (target.kind === "homeowner_job" && target.jobId) {
      setJobFocus(target.focus || null);
      const job = jobs.find((j) => j.id === target.jobId);
      if (!loading && jobs.length > 0 && !job) {
        setStaleNotice(STALE_CONTENT_MESSAGE);
        openJobsSegment("active", target.jobId);
        return;
      }
      const segment = job ? (jobSegment(job) as JobsSegment) : "active";
      openJobsSegment(segment === "quotes" || target.focus === "quote" ? "quotes" : segment, target.jobId);
      return;
    }
    if (target.kind === "stale") {
      setStaleNotice(STALE_CONTENT_MESSAGE);
      return;
    }
    navigateTab("inbox");
  }

  const applyNavFrame = useCallback((f: HomeownerNavFrame) => {
    const nextTab = sanitizeDashTab(f.tab);
    setCareSection(propertyCareSectionForTab(nextTab));
    setTab(nextTab);
    if (f.jobId !== undefined && f.tab !== "report") setSelectedJobId(f.jobId);
    if (f.jobsSegment) setJobsSegment(sanitizeJobsSegment(f.jobsSegment));
    if (f.tab === "report") {
      const nextStep =
        f.reportStep === "intake" || f.reportStep === "experts" || f.reportStep === "assessment"
          ? (f.reportStep as ReportStep)
          : "intake";
      setStep(nextStep);
      if (nextStep === "assessment") {
        let id = Number(f.jobId) || 0;
        if (!id) {
          try {
            id = Number(sessionStorage.getItem(lastAssessmentKeyRef.current)) || 0;
          } catch {
            id = 0;
          }
        }
        setRestoreReportJobId(id > 0 ? id : null);
      }
      setIntakePhase(normalizeIntakePhase(f.intakePhase));
      if (f.reportPath !== undefined) setReportPath(f.reportPath);
    }
  }, []);

  const navFrame = useMemo(
    (): HomeownerNavFrame => ({
      role: "homeowner",
      tab,
      jobId: tab === "jobs" ? selectedJobId : tab === "report" && step === "assessment" ? (activeJob?.id ?? null) : null,
      jobsSegment: tab === "jobs" ? jobsSegment : undefined,
      reportStep: tab === "report" ? step : undefined,
      intakePhase: tab === "report" && step === "intake" ? intakePhase : undefined,
      reportPath: tab === "report" ? reportPath : undefined,
    }),
    [tab, selectedJobId, jobsSegment, step, intakePhase, reportPath, activeJob?.id]
  );

  const { goHome, goBack, canBack, navigateTo } = useDashboardNavigation(
    "homeowner",
    "homeowner-dashboard",
    navFrame,
    applyNavFrame
  );
  const healthProfile = useMemo(() => {
    const base = normalizeHealthProfile(primaryProperty?.healthProfile as PropertyHealthProfile | null);
    return {
      ...base,
      beds: primaryProperty?.beds ?? base.beds,
      baths: primaryProperty?.baths ?? base.baths,
      sqft: primaryProperty?.sqft ?? base.sqft,
    };
  }, [primaryProperty]);

  async function saveProperty(
    propertyId: number,
    body: Partial<Property> & { homeSystems?: HomeSystemRecord[] }
  ): Promise<boolean> {
    setError(null);
    try {
      const r = await updateProperty(propertyId, body);
      if (!r.ok) {
        setError(r.message || "Could not save property.");
        return false;
      }
      if (r.property) {
        upsertPropertyInState(r.property, { makePrimary: false });
      } else {
        await refresh();
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save property.");
      return false;
    }
  }

  async function saveHealthProfile(propertyId: number, next: PropertyHealthProfile) {
    setError(null);
    try {
      // Optimistic local update so Overview / Maintenance reflect changes immediately
      setProperties((prev) =>
        prev.map((p) =>
          p.id === propertyId
            ? {
              ...p,
              healthProfile: next as Property["healthProfile"],
              beds: next.beds ?? p.beds,
              baths: next.baths ?? p.baths,
              sqft: next.sqft ?? p.sqft,
            }
            : p
        )
      );
      const r = await updatePropertyHealth(propertyId, next);
      if (!r.ok) {
        setError(r.message || "Could not save home details.");
        return;
      }
      if (r.property) {
        upsertPropertyInState(r.property, { makePrimary: false });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save home details.");
    }
  }

  function upsertPropertyInState(
    property: Property,
    opts?: { makePrimary?: boolean; forReport?: boolean }
  ) {
    setProperties((prev) => {
      const idx = prev.findIndex((p) => p.id === property.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...property };
        return next;
      }
      return [...prev, property];
    });
    if (opts?.makePrimary) setPrimaryPropertyId(property.id);
    if (opts?.forReport) setPropertyId(property.id);
  }

  async function adoptProperty(
    property: Property,
    opts?: { makePrimary?: boolean; forReport?: boolean; analyzeHealth?: boolean }
  ) {
    upsertPropertyInState(property, {
      makePrimary: opts?.makePrimary === true,
      forReport: opts?.forReport,
    });
    if (opts?.analyzeHealth !== false) {
      await syncHealthFromProperty(property.id, property);
    }
  }

  async function createAndAdoptProperty(
    body: Parameters<typeof createProperty>[0],
    opts?: { makePrimary?: boolean; forReport?: boolean; analyzeHealth?: boolean }
  ) {
    const r = await createProperty(body);
    if (!r.ok || !r.property) {
      return { ok: false as const, message: r.message || "Could not add property." };
    }
    await adoptProperty(r.property, {
      makePrimary: opts?.makePrimary ?? properties.length === 0,
      forReport: opts?.forReport,
      analyzeHealth: opts?.analyzeHealth,
    });
    return { ok: true as const, property: r.property };
  }

  async function syncHealthFromProperty(propertyId: number, propertyOverride?: Property) {
    const listed = propertyOverride ? null : await listProperties();
    const prop =
      propertyOverride ||
      listed?.properties?.find((p) => p.id === propertyId) ||
      properties.find((p) => p.id === propertyId);
    if (!prop) return;
    const analyzed = analyzePropertyHealthProfile(prop, prop.healthProfile as PropertyHealthProfile | null);
    await saveHealthProfile(propertyId, analyzed);
  }

  async function applyPropertyUpdate(property: Property) {
    upsertPropertyInState(property, { makePrimary: false });
    await syncHealthFromProperty(property.id, property);
  }

  async function reloadProperty(propertyId: number) {
    const listed = await listProperties();
    const prop =
      listed.properties?.find((p) => p.id === propertyId) ||
      properties.find((p) => p.id === propertyId);
    if (!prop) return null;
    upsertPropertyInState(prop, { makePrimary: false });
    return prop;
  }

  async function addHealthProperty(input: {
    addressLine1: string;
    addressLine2?: string;
    city?: string;
    state?: string;
    zip?: string;
    label?: string;
    addressVerified?: boolean;
    postalCodePlus4?: string;
  }) {
    setError(null);
    try {
      const r = await createAndAdoptProperty(
        {
          addressLine1: input.addressLine1,
          addressLine2: input.addressLine2,
          city: input.city,
          state: input.state,
          zip: input.zip,
          label: input.label,
          addressVerified: input.addressVerified,
          postalCodePlus4: input.postalCodePlus4,
          homeSystems: DEFAULT_HOME_SYSTEMS,
        },
        { makePrimary: true, analyzeHealth: true }
      );
      if (!r.ok) {
        setError(r.message || "Could not add address.");
        return null;
      }
      return r.property;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add address.");
      return null;
    }
  }

  function openRequestService(prefill?: HomeUpdateItem["requestPrefill"]) {
    setError(null);
    setStep("intake");
    setIntakePhase("describe");
    setReportPath(null);
    setAssessmentMode("diy");
    setAssessLoadingStep(null);
    setAssessmentMsg(null);
    setPendingAssessment(null);
    setPendingServiceRequestId(null);
    const handoff = readAssistantHandoff();
    if (handoff) {
      if (handoff.propertyId) setPropertyId(handoff.propertyId);
      if (handoff.category) {
        setCategory(handoff.category as HomeownerService);
        if (!handoff.requestSystemId) setRequestSystemId(categoryToTradeId(handoff.category));
      }
      if (handoff.requestSystemId) setRequestSystemId(handoff.requestSystemId);
      const descParts: string[] = [];
      if (handoff.title?.trim()) descParts.push(handoff.title.trim());
      if (handoff.description?.trim()) descParts.push(handoff.description.trim());
      if (handoff.assistantSummary?.trim()) descParts.push(`Assistant notes: ${handoff.assistantSummary.trim()}`);
      if (descParts.length) setDescription(descParts.join("\n\n").slice(0, 3000));
      if (handoff.issueArea) setIssueArea(handoff.issueArea as ServiceLocation);
      if (handoff.mediaDataUrl) {
        setMediaDataUrl(handoff.mediaDataUrl);
        setMediaType(handoff.mediaType || (String(handoff.mediaDataUrl).startsWith("data:video") ? "video" : "image"));
      }
      if (handoff.intent) {
        setAssistantHandoffIntent(handoff.intent);
        if (handoff.intent === "site_visit") setReportPath("experts");
        else setReportPath("ai");
      }
      clearAssistantHandoff();
    } else {
      setAssistantHandoffIntent(null);
      setEquipmentKey("");
      if (prefill?.systemId) setRequestSystemId(prefill.systemId);
      else if (prefill?.service) setRequestSystemId(categoryToTradeId(prefill.service));
      if (prefill?.area) setIssueArea(resolveServiceLocation(String(prefill.area), description));
      if (prefill?.service) setCategory(prefill.service);
      setDescription(prefill?.description || "");
      setMediaDataUrl(null);
      setMediaType(null);
      setAdditionalPhotos([]);
    }
    navigateTo({
      role: "homeowner",
      tab: "report",
      reportStep: "intake",
      intakePhase:
        handoff?.description || handoff?.title || prefill?.description || handoff?.category
          ? "details"
          : "describe",
      reportPath: handoff?.intent === "site_visit" ? "experts" : handoff?.intent ? "ai" : null,
      jobId: null,
    });
  }

  async function startDirectProfessionalFlow(prefill?: {
    service?: HomeownerService;
    description?: string;
  }) {
    setError(null);
    setHireScreenOpen(false);
    setAssessmentMsg(null);

    const selectedPropertyId =
      propertyId || primaryPropertyId || primaryProperty?.id || null;

    const selectedProperty = selectedPropertyId
      ? properties.find((p) => Number(p.id) === Number(selectedPropertyId)) || primaryProperty
      : primaryProperty;

    if (!selectedPropertyId || !selectedProperty) {
      openRequestService({
        service: prefill?.service,
        description: prefill?.description,
      });
      setAssessmentMode("expert");
      setReportPath("experts");
      setIntakePhase("describe");
      return;
    }

    if (!selectedProperty.zip || !String(selectedProperty.zip).trim()) {
      setError("Please add your property ZIP code before requesting a professional.");
      setTab("properties");
      return;
    }

    setBusy(true);
    try {
      const service = prefill?.service || (category as HomeownerService) || "Other services";
      const directDescription =
        String(prefill?.description || description || "").trim() ||
        `Professional service request for ${String(service)}`;
      const cityStateZip = [selectedProperty.city, selectedProperty.state, selectedProperty.zip]
        .filter(Boolean)
        .join(", ");

      const created = await createManagedJob({
        intent: "hire",
        category: service,
        title: `Professional service request — ${String(service)}`,
        description: directDescription,
        propertyId: Number(selectedPropertyId),
        serviceTiming: "weekday",
        preferredDate: undefined,
        preferredTimeSlot: "9-11",
        mediaDataUrl,
        mediaDataUrls: additionalPhotos,
        mediaType,
        contactName: user.name,
        contactPhone: user.phone || "",
        cityStateZip,
        propertyPurpose: propertyPurpose || undefined,
        transactionStage: transactionStage || undefined,
      });

      if (!created.ok || created.type !== "pending_service_request") {
        setError(created.message || "Could not save the professional service request.");
        return;
      }

      const pendingId = Number(created.pendingServiceRequestId);
      if (!Number.isFinite(pendingId) || pendingId <= 0) {
        setError("Your professional request was saved, but its saved-request ID was missing.");
        return;
      }

      const loaded = await getPendingProfessionalRequest(pendingId);
      const request = loaded.ok && loaded.pendingServiceRequest
        ? loaded.pendingServiceRequest
        : (created.pendingServiceRequest as PendingProfessionalRequest | undefined);
      if (!request) {
        setError("Your professional request was saved, but it could not be reopened.");
        return;
      }

      setPendingServiceRequestId(pendingId);
      setPendingAssessment({
        ok: true,
        pendingServiceRequestId: pendingId,
        pendingServiceRequest: request,
      } as PendingAssessmentSuccess);
      setActiveJob(null);
      setSelectedJobId(null);
      setAssessmentMode("expert");
      setReportPath("experts");
      setStep("assessment");
      setHireScreenOpen(false);
      setTab("report");
      navigateTo({
        role: "homeowner",
        tab: "report",
        reportStep: "assessment",
        reportPath: "experts",
        jobId: null,
      });
      scrollReportToTop();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the professional service request.");
    } finally {
      setBusy(false);
    }
  }

  function goBackOneReportStep() {
    setError(null);
    goBack();
  }

  async function openPendingHireRequest(id: number, pending?: PendingProfessionalRequest) {
    setError(null);
    setBusy(true);
    try {
      const loaded = pending
        ? { ok: true as const, pendingServiceRequest: pending }
        : await getPendingProfessionalRequest(id);
      const request = loaded.ok ? loaded.pendingServiceRequest : undefined;
      if (!request) {
        setError("This saved request is no longer available.");
        return;
      }
      setPendingServiceRequestId(id);
      setPendingAssessment({
        ok: true,
        pendingServiceRequestId: id,
        pendingServiceRequest: request,
      } as PendingAssessmentSuccess);
      setActiveJob(null);
      setSelectedJobId(null);
      setAssessmentMode("expert");
      setReportPath("experts");
      setStep("assessment");
      setHireScreenOpen(false);
      navigateTo({
        role: "homeowner",
        tab: "report",
        reportStep: "assessment",
        reportPath: "experts",
        jobId: null,
      });
      scrollReportToTop();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reopen the saved request.");
    } finally {
      setBusy(false);
    }
  }

  async function reopenPendingServiceRequest(id: number) {
    setError(null);
    setBusy(true);
    try {
      const loaded = await getPendingProfessionalRequest(id);
      if (!loaded.ok || !loaded.pendingServiceRequest) {
        setError(loaded.message || "This saved request is no longer available.");
        return;
      }

      const request = loaded.pendingServiceRequest;
      if (loaded.managedJob) {
        setActiveJob(loaded.managedJob);
        setSelectedJobId(loaded.managedJob.id);
        setSavedPendingRequests((prev) => prev.filter((item) => item.id !== id));
        navigateTo({
          role: "homeowner",
          tab: "jobs",
          jobId: loaded.managedJob.id,
          jobsSegment: "active",
        });
        return;
      }

      if (String(request.selectedAction || "").toLowerCase() === "hire") {
        await openPendingHireRequest(id, request);
        return;
      }

      // Reopening a saved request: send the AI consent the homeowner already gave this session.
      // Without it the server refuses (AI_ASSESSMENT_ACK_REQUIRED) and the page fell back to the
      // hire-a-professional view. No consent yet → ask for it, then run this again.
      const assessed = await assessPendingServiceRequest(id, {
        aiAssessmentConsent: hasStoredAiAck() ? prepareAiConsent() : undefined,
      });
      if (!assessed.ok && assessed.code === "AI_ASSESSMENT_ACK_REQUIRED") {
        requestAiAssessment(() => reopenPendingServiceRequest(id));
        return;
      }
      if (!assessed.ok && assessed.code === "HOMECARE_PLAN_REQUIRED") {
        setPendingServiceRequestId(id);
        setPendingAssessment(null);
        setUpgradePromptOpen(true);
        setError(assessed.message || "Fixera AI assessment is included with HomeCare Pro.");
        return;
      }
      if (!assessed.ok || !assessed.pendingServiceRequest) {
        setPendingServiceRequestId(id);
        setPendingAssessment(null);
        setAssessmentMode("expert");
        setReportPath("experts");
        setStep("assessment");
        navigateTo({
          role: "homeowner",
          tab: "report",
          reportStep: "assessment",
          reportPath: "experts",
          jobId: null,
        });
        setError(
          assessed.message ||
          "This saved request needs its Fixera assessment to finish before you can continue."
        );
        return;
      }

      setPendingServiceRequestId(id);
      setPendingAssessment(assessed);
      setActiveJob(null);
      setSelectedJobId(null);
      setAssessmentMode(
        request.selectedAction === "hire" || request.selectedAction === "homecare"
          ? "expert"
          : "diy"
      );
      setReportPath("experts");
      setStep("assessment");
      navigateTo({
        role: "homeowner",
        tab: "report",
        reportStep: "assessment",
        reportPath: "experts",
        jobId: null,
      });
      scrollReportToTop();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reopen the saved request.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    const started = performance.now();
    if (jobs.length === 0) setLoading(true);
    if (properties.length === 0) setPropertiesLoading(true);
    setError(null);
    const jobsPromise = listMyManagedJobs()
      .then((j) => {
        if (j.ok) {
          setJobs(j.jobs || []);
        } else {
          setError(j.message || "Could not load your jobs. Please refresh and try again.");
        }
        return j;
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load your jobs. Please refresh and try again.");
        return { ok: false as const };
      })
      .finally(() => setLoading(false));
    const propsPromise = listProperties()
      .then((p) => {
        if (p.ok) setProperties(p.properties || []);
        return p;
      })
      .catch(() => ({ ok: false as const }))
      .finally(() => setPropertiesLoading(false));
    const pendingPromise = listPendingServiceRequests()
      .then((r) => {
        if (r.ok) {
          const visiblePendingRequests = (r.pendingServiceRequests || []).filter((item) => {
            const row = item as typeof item & Record<string, unknown>;
            const paymentStatus = String(
              row.payment_status ?? row.paymentStatus ?? ""
            ).trim().toLowerCase();
            const managedJobId = row.managed_job_id ?? row.managedJobId;

            // A successfully paid request is no longer a saved/pending request.
            // Keep this client-side guard so an old/stale pending row cannot
            // reappear after the dashboard refreshes.
            if (["succeeded", "paid", "captured"].includes(paymentStatus)) {
              return false;
            }
            if (managedJobId != null && String(managedJobId).trim() !== "") {
              return false;
            }
            const expiresAt = row.checkout_expires_at ?? row.checkoutExpiresAt;
            if (expiresAt && new Date(String(expiresAt)).getTime() <= Date.now()) {
              return false;
            }
            return true;
          });
          setSavedPendingRequests(visiblePendingRequests);
        }
        return r;
      })
      .catch(() => ({ ok: false as const }))
      ;
    const [j, p, pending] = await Promise.all([jobsPromise, propsPromise, pendingPromise]);
    if (!j.ok && !p.ok && !pending.ok) setError("Could not load your account data.");
    console.info(JSON.stringify({
      event: "dashboard_data",
      durationMs: Math.round(performance.now() - started),
      jobsOk: Boolean(j.ok),
      propertiesOk: Boolean(p.ok),
    }));
  }

  // Keep the homeowner lifecycle synchronized with Admin/Contractor changes.
  // Same-tab/cross-tab mutations are event-driven; separate devices use ONE
  // lightweight jobs request every 12s instead of refreshing properties +
  // pending requests + jobs together. This prevents the previous 429 storm.
  useEffect(() => {
    if (!user?.id) return;

    let timer: number | null = null;
    let stopped = false;
    let inFlight = false;
    let delayMs = 8000;

    const refreshJobsOnly = async (reason: string) => {
      if (stopped || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const result = await listMyManagedJobs();
        const status = Number((result as unknown as { status?: number }).status || 0);
        if (result.ok) {
          setJobs(result.jobs || []);
          delayMs = 8000;
        } else if (status === 429) {
          // Back off rather than creating a retry loop while the server is
          // protecting the API. The central fetch monitor also logs 429.
          delayMs = 30000;
          console.warn("[FixBridge lifecycle] homeowner jobs refresh backed off after 429", { reason });
        } else if (status === 401 || status === 403) {
          delayMs = 20000;
          console.warn("[FixBridge lifecycle] homeowner jobs refresh denied", { reason, status });
        } else {
          delayMs = 10000;
        }
      } catch (error) {
        delayMs = 10000;
        console.warn("[FixBridge lifecycle] homeowner jobs refresh failed", error);
      } finally {
        inFlight = false;
        if (!stopped) {
          if (timer != null) window.clearTimeout(timer);
          timer = window.setTimeout(() => void refreshJobsOnly("poll"), delayMs);
        }
      }
    };

    const onWorkflowMutated = (event: Event) => {
      const detail = (event as CustomEvent<{ jobId?: number | null }>).detail;
      const changedJobId = detail?.jobId != null ? Number(detail.jobId) : null;
      if (changedJobId != null && !Number.isFinite(changedJobId)) return;
      void refreshJobsOnly("workflow-mutated");
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void refreshJobsOnly("visible");
    };

    window.addEventListener("fixbridge:workflow-mutated", onWorkflowMutated);
    document.addEventListener("visibilitychange", onVisibility);
    void refreshJobsOnly("mount");

    return () => {
      stopped = true;
      window.removeEventListener("fixbridge:workflow-mutated", onWorkflowMutated);
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [user?.id]);

  async function handleSaveZipAndProceed() {
    if (!showZipPromptPropertyId || !isValidUsZip(zipPromptInput)) {
      alert("Please enter a valid 5-digit US ZIP code.");
      return;
    }
    setBusy(true);
    try {
      const token = getStoredToken();
      if (!token) {
        alert("Please sign in again.");
        return;
      }
      const res = await fetch(`/api/properties/${showZipPromptPropertyId}/zip`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ zip: normalizeZip(zipPromptInput) }),
      });
      const data = await res.json();
      if (!data.ok) {
        alert(data.message || "Failed to save ZIP code.");
        return;
      }

      const zipPropertyId = showZipPromptPropertyId;
      const action = zipPromptAction;
      setShowZipPromptPropertyId(null);
      setZipPromptInput("");
      setZipPromptAction(null);

      const reloaded = zipPropertyId ? await reloadProperty(zipPropertyId) : null;
      if (reloaded) {
        await syncHealthFromProperty(reloaded.id, reloaded);
      } else {
        await refresh();
      }

      if (action) {
        if (action === "ai") {
          requestAiAssessment();
        } else {
          await submitIssue(action);
        }
      }
    } catch (e: any) {
      alert(e.message || "Failed to save ZIP code.");
    } finally {
      setBusy(false);
    }
  }

  function closeAddressPrompt() {
    setShowAddressPromptPropertyId(null);
    setAddressPromptJobId(null);
    setAddressPromptLine1("");
    setAddressPromptLine2("");
    setAddressPromptCity("");
    setAddressPromptState("");
    setAddressPromptZip("");
  }

  function closeAddAddressModal() {
    setShowAddAddressModal(false);
    setModalActionAfterSave(null);
    setModalAddressLine1("");
    setModalAddressLine2("");
    setModalCity("");
    setModalState("");
    setModalZip("");
    setModalAddressVerification({
      status: "unverified",
      addressVerified: false,
      provider: null,
      postalCodePlus4: null,
    });
  }

  async function handleSaveAddressAndProceed() {
    if (!showAddressPromptPropertyId) return;
    if (!addressPromptLine1.trim() || !addressPromptCity.trim() || !addressPromptState.trim() || !addressPromptZip.trim()) {
      alert("Please fill in all required address fields.");
      return;
    }
    if (!isValidUsZip(addressPromptZip)) {
      alert("Please enter a valid 5-digit US ZIP code.");
      return;
    }
    setBusy(true);
    try {
      const token = getStoredToken();
      if (!token) {
        alert("Please sign in again.");
        return;
      }
      const res = await fetch(`/api/properties/${showAddressPromptPropertyId}/address`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          addressLine1: addressPromptLine1.trim(),
          addressLine2: addressPromptLine2.trim() || undefined,
          city: addressPromptCity.trim(),
          state: normalizeUsStateCode(addressPromptState),
          zip: normalizeZip(addressPromptZip),
          addressVerified: addressPromptVerification.addressVerified,
          postalCodePlus4: addressPromptVerification.postalCodePlus4 || undefined,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        alert(data.message || "Failed to update address.");
        return;
      }

      const propertyIdForAddress = showAddressPromptPropertyId;
      const jobId = addressPromptJobId;
      closeAddressPrompt();

      if (data.property && propertyIdForAddress) {
        const existing = properties.find((p) => p.id === propertyIdForAddress);
        if (existing) {
          upsertPropertyInState({ ...existing, ...data.property });
        }
      }
      const reloaded = propertyIdForAddress ? await reloadProperty(propertyIdForAddress) : null;
      if (reloaded) {
        await syncHealthFromProperty(reloaded.id, reloaded);
      } else {
        await refresh();
      }

      if (jobId) {
        const r = await payDispatchFee(jobId);
        if (r.ok && r.url) {
          window.location.href = r.url;
        } else {
          alert(r.message || "Stripe checkout could not be started.");
        }
      }
    } catch (e: any) {
      alert(e.message || "Failed to update address.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAddressModal() {
    const structured = {
      addressLine1: modalAddressLine1.trim(),
      addressLine2: modalAddressLine2.trim(),
      city: modalCity.trim(),
      state: normalizeUsStateCode(modalState),
      zip: modalZip.trim(),
    };
    if (!isAddressComplete(structured) || !isValidUsZip(structured.zip)) {
      alert("Please fill in Address Line 1, City, State, and a valid ZIP Code.");
      return;
    }
    setBusy(true);
    try {
      const r = await createAndAdoptProperty(
        {
          addressLine1: structured.addressLine1,
          addressLine2: structured.addressLine2 || undefined,
          city: structured.city,
          state: structured.state,
          zip: normalizeZip(structured.zip),
          addressVerified: modalAddressVerification.addressVerified,
          postalCodePlus4: modalAddressVerification.postalCodePlus4 || undefined,
          country: "US",
          streetAddress: structured.addressLine1,
          label: structured.addressLine1,
          homeSystems: DEFAULT_HOME_SYSTEMS,
        },
        { makePrimary: true, forReport: true, analyzeHealth: true }
      );
      if (r.ok) {
        const action = modalActionAfterSave;
        closeAddAddressModal();
        if (action) {
          if (action === "ai") {
            requestAiAssessment();
          } else if (action === "experts") {
            setError(null);
            setStep("experts");
          }
        }
      } else {
        alert(r.message || "Could not save property.");
      }
    } catch (e: any) {
      alert(e.message || "Failed to save property.");
    } finally {
      setBusy(false);
    }
  }

  function speakText(text: string) {
    if ("speechSynthesis" in window) {
      if (speakingText) {
        window.speechSynthesis.cancel();
        if (speakingText === text) {
          setSpeakingText(null);
          return;
        }
      }

      const plainText = text
        .replace(/\*\*+/g, "")
        .replace(/\*+/g, "")
        .replace(/`+/g, "")
        .replace(/#+/g, "");

      const utterance = new SpeechSynthesisUtterance(plainText);
      utterance.onend = () => setSpeakingText(null);
      utterance.onerror = () => setSpeakingText(null);
      setSpeakingText(text);
      window.speechSynthesis.speak(utterance);
    } else {
      alert("Text-to-speech is not supported in this browser.");
    }
  }

  useEffect(() => {
    return () => {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    // Resume an in-flight assessment only on the report tab. Do not use the shared `busy`
    // flag — that locked uploads, passport save, and HomeCare upgrades across the portal.
    if (tab !== "report" || step !== "assessment" || !activeJob?.id) return;
    if (hasRenderableAssessment(activeJob)) return;
    if (!isAssessmentProcessing(activeJob)) return;
    if (assessInFlightRef.current === activeJob.id) return;
    if (assessmentRecoveryRef.current === activeJob.id) return;
    assessmentRecoveryRef.current = activeJob.id;
    const jobId = activeJob.id;
    const propZip = properties.find((p) => p.id === activeJob.propertyId)?.zip || null;
    void (async () => {
      try {
        // Only resume work the server is still doing. A finished or failed run needs a fresh
        // acknowledgment to restart, and calling it again here would hide the real result.
        const latest = await getManagedJob(jobId).catch(() => null);
        if (latest?.ok && latest.job && !isAssessmentProcessing(latest.job)) {
          setActiveJob(latest.job);
          return;
        }
        const assessed = await runAssessWithProgress(jobId, propZip);
        if (assessed.ok && assessed.job) {
          setActiveJob(assessed.job);
          setAssessmentMsg(assessed.warning || assessed.pricing?.message || null);
        } else {
          setAssessmentMsg(normalizeAssessmentMessage(assessed.message));
        }
      } finally {
        // Keep the guard so a failed poll cannot restart forever.
      }
    })();
    // Intentionally omit `busy` and `properties` — those retriggered this loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, step, activeJob?.id, activeJob?.assessmentStatus, activeJob?.aiAssessment]);

  useEffect(() => {
    if (savedPendingRequests.length === 0) return;
    const timer = window.setInterval(() => setPendingExpiryNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [savedPendingRequests.length]);

  useEffect(() => {
    void refresh();
    void listGoProPlans()
      .then((r) => {
        const codes = (r.plans || []).filter((p) => p.unlocksDiy).map((p) => p.code);
        if (codes.length) setDiyUnlockCodes(codes);
      })
      .catch(() => {
        /* keep defaults */
      });

    try {
      const guestJobId = localStorage.getItem("fixbridge-guest-job-id");
      if (guestJobId) {
        const id = Number(guestJobId);
        localStorage.removeItem("fixbridge-guest-job-id");
        void (async () => {
          try {
            const r = await getManagedJob(id);
            if (r.ok && r.job) {
              setActiveJob(r.job);
              setSelectedJobId(id);
              setReportPath("ai");
              setAssessmentMode("diy");
              setStep("assessment");
              setTab("report");
              scrollReportToTop();
              if (!r.job.aiAssessment && !isAssessmentProcessing(r.job)) {
                const zip = (r.job as any).zip || r.job.cityStateZip?.match(/\b\d{5}\b/)?.[0] || null;
                // const zip = r.job.zip || r.job.cityStateZip?.match(/\b\d{5}\b/)?.[0] || null;
                requestAiAssessment(async () => {
                  const assessed = await runAssessWithProgress(id, zip);
                  if (assessed.ok && assessed.job) {
                    setActiveJob(assessed.job);
                    setAssessmentMsg(assessed.warning || assessed.pricing?.message || null);
                  } else {
                    setAssessmentMsg(normalizeAssessmentMessage(assessed.message));
                  }
                });
              } else if (isAssessmentProcessing(r.job) && !hasRenderableAssessment(r.job)) {
                const zip = (r.job as any).zip || r.job.cityStateZip?.match(/\b\d{5}\b/)?.[0] || null;
                // const zip = r.job.zip || r.job.cityStateZip?.match(/\b\d{5}\b/)?.[0] || null;
                const assessed = await runAssessWithProgress(id, zip);
                if (assessed.ok && assessed.job) {
                  setActiveJob(assessed.job);
                  setAssessmentMsg(assessed.warning || assessed.pricing?.message || null);
                } else {
                  setAssessmentMsg(normalizeAssessmentMessage(assessed.message));
                }
              }
              await refresh();
            } else {
              setSelectedJobId(id);
              setTab("jobs");
            }
          } catch {
            setSelectedJobId(id);
            setTab("jobs");
          }
        })();
      }

      const pendingPaymentParams = new URLSearchParams(window.location.search);
      const pendingReturnIdFromUrl = Number(pendingPaymentParams.get("pendingServiceRequestId") || 0);
      const pendingPaymentPaid = pendingPaymentParams.get("paid") === "pending-professional";
      const pendingPaymentCanceled = pendingPaymentParams.get("canceled") === "pending-professional";
      const pendingStoredId = Number(sessionStorage.getItem("fixbridge-pending-service-request-id") || 0);
      const pendingReturnId = pendingReturnIdFromUrl || pendingStoredId;

      if (pendingReturnId > 0 && (pendingPaymentPaid || pendingPaymentCanceled)) {
        sessionStorage.removeItem("fixbridge-pending-service-request-id");
        sessionStorage.removeItem("fixbridge-pending-service-request-result");

        if (pendingPaymentCanceled) {
          setError("Payment was canceled. Your saved request is still available.");
          setPendingServiceRequestId(pendingReturnId);
          navigateTab("overview");
          void refresh();
          window.history.replaceState({}, document.title, window.location.pathname);
        } else {
          // Stripe's success URL is authoritative for the payment event. Show the
          // requested success popup immediately, while the webhook conversion is
          // reconciled in the background. A slow webhook must never ask the user
          // to pay again or delete the saved request.
          setPendingServiceRequestId(pendingReturnId);
          setShowPaymentSuccess(true);
          setTab("report");
          setStep("assessment");
          setAssessmentMode("expert");
          setReportPath("experts");
          void (async () => {
            for (let i = 0; i < 60; i++) {
              try {
                const result = await getPendingProfessionalRequest(pendingReturnId);
                if (result.ok && result.managedJob) {
                  setActiveJob(result.managedJob);
                  setSelectedJobId(result.managedJob.id);
                  setPendingAssessment(null);
                  setSavedPendingRequests((prev) => prev.filter((item) => item.id !== pendingReturnId));
                  await refresh();
                  return;
                }
              } catch {
                // Keep reconciling while the Stripe webhook finalizes the conversion.
              }
              await new Promise((resolve) => setTimeout(resolve, 1500));
            }
          })();
        }
      }

      const invoiceReturnParams = new URLSearchParams(window.location.search);
      const invoicePaidNumber = String(invoiceReturnParams.get("invoicePaid") || "").trim();
      const invoiceCanceledNumber = String(invoiceReturnParams.get("invoice") || "").trim();

      if (invoicePaidNumber) {
        setInvoicePaymentMsg("Confirming your invoice payment with FixBridge...");
        setTab("jobs");
        void (async () => {
          for (let i = 0; i < 30; i++) {
            try {
              const status = await homeownerInvoicePaymentStatus(invoicePaidNumber);
              if (status.ok && status.paid) {
                setInvoicePaymentMsg("Payment received OK");
                await refresh();
                window.history.replaceState({}, document.title, window.location.pathname);
                return;
              }
            } catch {
              // Keep polling while the Stripe webhook settles the invoice.
            }
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
          // Do not claim failure or ask the homeowner to pay again merely
          // because Stripe's webhook is delayed.
          setInvoicePaymentMsg("Payment is still being confirmed. Please stay on this page; no second payment is needed.");
          window.history.replaceState({}, document.title, window.location.pathname);
        })();
      } else if (invoiceCanceledNumber) {
        setInvoicePaymentMsg("Payment was canceled. Your invoice remains available to pay later.");
        setTab("jobs");
        window.history.replaceState({}, document.title, window.location.pathname);
      }

      const dispatchStripeJobId = sessionStorage.getItem("fixbridge-stripe-active-job-id");
      const dispatchConfirming = sessionStorage.getItem("fixbridge-dispatch-confirming") === "1";
      const dispatchCanceled = sessionStorage.getItem("fixbridge-dispatch-canceled") === "1";
      const paymentUrlParams = new URLSearchParams(window.location.search);
      const dispatchPaidReturn = paymentUrlParams.get("paid") === "dispatch";
      const dispatchPaidJobId = Number(paymentUrlParams.get("job") || dispatchStripeJobId || 0);

      // Stripe only redirects to the paid=dispatch URL after Checkout succeeds.
      // Show the requested success popup immediately, then reconcile the managed
      // job in the background so the homeowner never sees a false payment-failure
      // message while the Stripe webhook is still catching up.
      if (dispatchPaidReturn && dispatchPaidJobId > 0) {
        sessionStorage.removeItem("fixbridge-dispatch-confirming");
        sessionStorage.removeItem("fixbridge-dispatch-canceled");
        setDispatchSuccessMsg(null);
        setSelectedJobId(dispatchPaidJobId);
        setShowPaymentSuccess(true);
        void (async () => {
          for (let i = 0; i < 60; i++) {
            try {
              const r = await getManagedJob(dispatchPaidJobId);
              const job = r.ok ? r.job : null;
              const paid =
                job &&
                (job.visitFeeAuthorized === true ||
                  Boolean(job.paymentCompletedAt) ||
                  ["paid_for_dispatch", "awaiting_contractor"].includes(String(job.status)));
              if (paid) {
                setActiveJob(job);
                setSelectedJobId(dispatchPaidJobId);
                await refresh();
                return;
              }
            } catch {
              // Keep reconciling while Stripe/webhook processing settles.
            }
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        })();
      } else if (dispatchConfirming) {
        setDispatchSuccessMsg("Confirming payment with FixBridge...");
        setTab("report");
        setStep("assessment");
        setAssessmentMode("expert");
        if (dispatchStripeJobId) {
          setSelectedJobId(Number(dispatchStripeJobId));
        }
        sessionStorage.removeItem("fixbridge-dispatch-confirming");
        const confirmJobId = Number(dispatchStripeJobId || 0);
        if (confirmJobId) {
          void (async () => {
            for (let i = 0; i < 12; i++) {
              try {
                const r = await getManagedJob(confirmJobId);
                const job = r.ok ? r.job : null;
                const paid =
                  job &&
                  (job.visitFeeAuthorized === true ||
                    Boolean(job.paymentCompletedAt) ||
                    ["paid_for_dispatch", "awaiting_contractor"].includes(String(job.status)));
                if (paid) {
                  setDispatchSuccessMsg("Service booked. Your professional request is on Home.");
                  navigateTab("overview");
                  setSelectedJobId(confirmJobId);
                  return;
                }
              } catch {
                /* keep polling */
              }
              await new Promise((resolve) => setTimeout(resolve, 2000));
            }
            // Keep the confirmation state neutral if Stripe is still settling.
            // Do not tell a successfully redirected customer to pay again.
            setDispatchSuccessMsg("Payment successful. Confirming your service request with FixBridge…");
          })();
        }
      } else if (dispatchCanceled) {
        setError("Payment was not completed. Your request has not been submitted for dispatch. Return to checkout to try again.");
        if (dispatchStripeJobId) {
          setSelectedJobId(Number(dispatchStripeJobId));
        }
        sessionStorage.removeItem("fixbridge-dispatch-canceled");
      } else if (dispatchStripeJobId) {
        const upgradeReturn = sessionStorage.getItem("fixbridge-upgrade-return");
        setSelectedJobId(Number(dispatchStripeJobId));
        if (upgradeReturn === "diy" || upgradeReturn === "report" || upgradeReturn === "hire") {
          setTab("report");
          setStep("assessment");
          setAssessmentMode(upgradeReturn === "hire" ? "expert" : "diy");
          sessionStorage.removeItem("fixbridge-upgrade-return");
        } else {
          setTab("jobs");
        }
      }

      if (dispatchStripeJobId) {
        sessionStorage.removeItem("fixbridge-stripe-active-job-id");
      }

      const invoiceConfirming = sessionStorage.getItem("fixbridge-invoice-confirming");
      const invoiceCanceled = sessionStorage.getItem("fixbridge-invoice-canceled");
      if (invoiceConfirming) {
        setInvoicePaymentMsg("Confirming your payment...");
        setTab("jobs");
        const invNum = invoiceConfirming;
        void (async () => {
          for (let i = 0; i < 15; i++) {
            try {
              const r = await homeownerInvoicePaymentStatus(invNum);
              if (r.ok && r.paid) {
                try {
                  sessionStorage.removeItem("fixbridge-invoice-confirming");
                } catch {
                  /* ignore */
                }
                setInvoicePaymentMsg("Payment received OK");
                void refresh();
                return;
              }
            } catch {
              /* keep polling */
            }
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
          try {
            sessionStorage.removeItem("fixbridge-invoice-confirming");
          } catch {
            /* ignore */
          }
          setInvoicePaymentMsg(null);
          setError(
            "We could not confirm your payment yet. If you were charged, refresh this page or contact support - do not pay again."
          );
        })();
      } else if (invoiceCanceled) {
        setError("Payment wasn't completed. Please try again.");
        setTab("jobs");
        sessionStorage.removeItem("fixbridge-invoice-canceled");
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (selectedJobId && step === "assessment" && tab === "report") {
      const j = jobs.find((x) => x.id === selectedJobId);
      if (j) {
        setActiveJob((prev) => {
          if (!prev || prev.id !== j.id) return j;
          if (prev.aiAssessment && !j.aiAssessment) return prev;
          return j;
        });
      }
    }
  }, [selectedJobId, jobs, step, tab]);

  async function handleSubscribe(jobId?: number, planCode = PAID_HOME_CARE_PLAN_CODE) {
    // If a saved request exists, still reconcile it even when HomeCare Pro is
    // already active. The backend will convert the pending request without
    // starting another Stripe checkout.
    if (user.homeCareSubscription?.isPro && pendingServiceRequestId == null) {
      setError(null);
      return;
    }
    if (user.homeCareSubscription?.paymentIssue) {
      setError("There's a problem with your HomeCare Pro billing. Update your payment method instead of starting a new subscription.");
      void handleManageBilling();
      return;
    }
    setCheckoutBusy(true);
    setError(null);
    try {
      let originTab: string | null = null;
      try {
        originTab = sessionStorage.getItem(UPGRADE_ORIGIN_TAB_KEY);
      } catch {
        /* ignore */
      }
      const returnTo =
        tab === "report" || diyView === "step" || diyView === "home"
          ? "diy"
          : tab === "go-pro"
            ? originTab === "report" ? "report" : "dashboard"
            : tab;
      try {
        sessionStorage.setItem("fixbridge-upgrade-return", returnTo);
      } catch {
        /* ignore */
      }
      const r = await startSubscription(planCode, jobId, returnTo, pendingServiceRequestId ?? undefined);
      if (r.alreadySubscribed) {
        const me = await validateToken({ syncCheckout: true });
        if (me.ok) onUserUpdated?.(me.user);
        if (r.managedJobId) {
          const managed = await getManagedJob(Number(r.managedJobId));
          if (managed.ok && managed.job) {
            setActiveJob(managed.job);
            setSelectedJobId(managed.job.id);
            setPendingServiceRequestId(null);
            setPendingAssessment(null);
            setSavedPendingRequests((prev) => prev.filter((item) => item.id !== pendingServiceRequestId));
            navigateTo({
              role: "homeowner",
              tab: "jobs",
              jobId: managed.job.id,
              jobsSegment: "active",
            });
          }
        }
        await refresh();
        setError(null);
        return;
      }
      if (!r.ok) {
        if (r.code === "BILLING_ISSUE") {
          setError(r.message || "There's a problem with your HomeCare Pro billing.");
          void handleManageBilling();
          return;
        }
        setError(r.message || "Failed to start subscription.");
        return;
      }
      if (r.url) {
        window.location.href = r.url;
        return;
      }
      setError("Stripe checkout could not be started. Check payment configuration.");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not complete subscription.");
    } finally {
      setCheckoutBusy(false);
    }
  }

  async function refreshHomeCareEntitlement() {
    const me = await validateToken({ syncCheckout: true });
    if (me.ok) onUserUpdated?.(me.user);
    return me;
  }

  async function handleManageBilling() {
    setSubActionBusy(true);
    setError(null);
    try {
      const r = await openHomeCareBillingPortal();
      if (r.ok && r.url) {
        window.location.href = r.url;
        return;
      }
      setError(r.message || "Billing management is not available yet.");
    } finally {
      setSubActionBusy(false);
    }
  }

  const handleAuthenticatedCheckout = async (planCode: string) => {
    await handleSubscribe(selectedJobId || undefined, planCode);
  };

  function handleSelectGoProPlan(plan: GoProPlanCard) {
    if (!plan.planCode) return;
    void handleSubscribe(selectedJobId || undefined, plan.planCode);
  }

  // After a completed HomeCare checkout, go back to where the plans were opened from.
  useEffect(() => {
    if (!showSubscriptionSuccess) return;
    let origin: string | null = null;
    try {
      origin = sessionStorage.getItem(UPGRADE_ORIGIN_TAB_KEY);
      sessionStorage.removeItem(UPGRADE_ORIGIN_TAB_KEY);
    } catch {
      /* ignore */
    }
    if (origin === "report") resumeIntakeDraft();
    else if (origin && origin !== "go-pro") navigateTab(sanitizeDashTab(origin));
    else if (tab === "go-pro") navigateTab("overview");
    // Run once per success.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSubscriptionSuccess]);

  const successPlanCard =
    goProPlans.find((p) => p.planCode === subscriptionSuccessPlanCode) ||
    goProPlans.find((p) => p.planCode === user.planCode) ||
    null;

  const { isPro: hasHomeCarePro } = resolveClientProAccess(user);
  const hasDiyAccess = Boolean(
    hasHomeCarePro || (user.planCode && diyUnlockCodes.includes(user.planCode))
  );
  const homeCareSub = user.homeCareSubscription ?? null;

  function handleProActivated(feature: ProFeatureId | null) {
    if (!feature) return;
    if (feature === "document_vault") setTab("documents");
    if (feature === "maintenance_calendar") openPropertyCare("maintenance");
    if (feature === "property_aware_ai") openPropertyCare("passport");
  }

  useEffect(() => {
    if (user.homeCareSubscription != null) return;
    let cancelled = false;
    void validateToken().then((r) => {
      if (!cancelled && r.ok) onUserUpdated?.(r.user);
    });
    return () => {
      cancelled = true;
    };
  }, [user.id, user.homeCareSubscription, onUserUpdated]);

  useEffect(() => {
    if (user.homeCareSubscription == null || hasHomeCarePro || homeCareSub?.paymentIssue) return;
    if (tab === "documents") {
      promptProUpgrade("document_vault", tab);
    }
  }, [tab, hasHomeCarePro, user.homeCareSubscription, homeCareSub?.paymentIssue]);

  useEffect(() => {
    const code = partnerCode.trim().toUpperCase();
    try {
      if (code) sessionStorage.setItem("fixbridge-partner-code", code);
      else sessionStorage.removeItem("fixbridge-partner-code");
    } catch {
      // ignore
    }
    if (!code) {
      setPartnerInfo(null);
      setPartnerLookingUp(false);
      return;
    }
    let cancelled = false;
    setPartnerLookingUp(true);
    void lookupPartner(code).then((r) => {
      if (cancelled) return;
      setPartnerLookingUp(false);
      if (r.ok && r.partner) {
        setPartnerInfo(r.partner);
      } else {
        setPartnerInfo(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [partnerCode]);

  useEffect(() => {
    const code = discountCode.trim().toUpperCase();
    try {
      if (code) sessionStorage.setItem("fixbridge-discount-code", code);
      else sessionStorage.removeItem("fixbridge-discount-code");
    } catch {
      // ignore
    }
    if (!code) {
      setDiscountInfo(null);
      setDiscountMessage(null);
      setDiscountLookingUp(false);
      return;
    }
    let cancelled = false;
    setDiscountLookingUp(true);
    void lookupDiscount(code).then((r) => {
      if (cancelled) return;
      setDiscountLookingUp(false);
      if (r.ok && r.discount) {
        setDiscountInfo(r.discount);
        setDiscountMessage(null);
      } else {
        setDiscountInfo(null);
        setDiscountMessage(r.message || "Discount code not found or not valid.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [discountCode]);

  useEffect(() => {
    if (user.id == null || Number.isNaN(Number(user.id))) return;
    const draft = loadIntakeDraft(Number(user.id));
    setHasIntakeDraft(
      Boolean(draft && (draft.intakePhase !== "describe" || draft.description || draft.requestSystemId))
    );
    if (draft?.savedAt) setIntakeDraftSavedAt(draft.savedAt);
  }, [user.id]);

  useEffect(() => {
    if (tab !== "report") return;
    if (step === "assessment" && !activeJob && restoreReportJobId == null && pendingServiceRequestId == null && !pendingAssessment && assessLoadingStep == null && !hireScreenOpen) {
      setStep("intake");
      setIntakePhase("describe");
    }
    if (step === "intake") {
      setIntakePhase((phase) => normalizeIntakePhase(phase));
    }
  }, [tab, step, activeJob, restoreReportJobId, pendingServiceRequestId, pendingAssessment, assessLoadingStep, hireScreenOpen]);

  // Remember the request shown on the result screen (per browser tab).
  useEffect(() => {
    if (tab !== "report" || step !== "assessment" || !activeJob?.id) return;
    setLastAssessmentJobId(activeJob.id);
    try {
      sessionStorage.setItem(lastAssessmentKey, String(activeJob.id));
    } catch {
      /* private mode: in-memory only */
    }
  }, [tab, step, activeJob?.id, lastAssessmentKey]);

  // Coming back to the result step with nothing loaded → reload the saved request from the server.
  useEffect(() => {
    if (tab !== "report" || step !== "assessment" || activeJob || restoreReportJobId == null) return;
    let cancelled = false;
    void getManagedJob(restoreReportJobId)
      .then((r) => {
        if (cancelled) return;
        if (r?.ok && r.job) {
          setActiveJob(r.job);
          setSelectedJobId(r.job.id);
        } else {
          setStep("intake");
          setIntakePhase("describe");
        }
      })
      .catch(() => {
        if (!cancelled) setStep("intake");
      })
      .finally(() => {
        if (!cancelled) setRestoreReportJobId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, step, activeJob, restoreReportJobId]);

  useEffect(() => {
    if (tab !== "report" || step !== "intake") return;
    const timer = window.setTimeout(() => {
      saveIntakeDraft({
        userId: Number(user.id),
        intakePhase,
        requestSystemId,
        issueArea,
        description,
        adaptiveAnswers,
        propertyId,
        equipmentKey,
        partnerCode,
        mediaDataUrl,
        mediaType,
        savedAt: new Date().toISOString(),
      });
      setIntakeDraftSavedAt(new Date().toISOString());
      setHasIntakeDraft(intakePhase !== "describe" || Boolean(description.trim()) || Boolean(requestSystemId));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    tab,
    step,
    user.id,
    intakePhase,
    requestSystemId,
    issueArea,
    description,
    adaptiveAnswers,
    propertyId,
    equipmentKey,
    partnerCode,
    mediaDataUrl,
    mediaType,
  ]);

  function resumeIntakeDraft() {
    if (!user.id) return;
    const draft = loadIntakeDraft(Number(user.id));
    if (!draft) return;
    restoreIntakeDraftFields(draft);
    navigateTo({
      role: "homeowner",
      tab: "report",
      reportStep: "intake",
      intakePhase: normalizeIntakePhase(draft.intakePhase),
      reportPath: null,
      jobId: null,
    });
  }

  function restoreIntakeDraftFields(draft: NonNullable<ReturnType<typeof loadIntakeDraft>>) {
    setIntakePhase(normalizeIntakePhase(draft.intakePhase));
    if (draft.requestSystemId) setRequestSystemId(draft.requestSystemId);
    if (draft.issueArea) setIssueArea(draft.issueArea);
    if (draft.description) setDescription(draft.description);
    if (draft.adaptiveAnswers) setAdaptiveAnswers(draft.adaptiveAnswers);
    if (draft.propertyId) setPropertyId(draft.propertyId);
    if (draft.equipmentKey) setEquipmentKey(draft.equipmentKey);
    if (draft.partnerCode) setPartnerCode(draft.partnerCode);
    if (draft.mediaDataUrl) {
      setMediaDataUrl(draft.mediaDataUrl);
      setMediaType(draft.mediaType);
    }
  }

  // Opening the dashboard on the request form (page reload, return from checkout) restores the
  // saved draft before the form's autosave can overwrite it with empty fields.
  useEffect(() => {
    if (tab !== "report" || step !== "intake" || description.trim() || !user.id) return;
    const draft = loadIntakeDraft(Number(user.id));
    if (draft && (draft.description || draft.requestSystemId || draft.mediaDataUrl)) restoreIntakeDraftFields(draft);
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedJobId) {
      setProposal(null);
      return;
    }
    void getProposal(selectedJobId).then((r) => {
      if (r.ok) setProposal(r.proposal);
    });
  }, [selectedJobId, jobs]);

  async function onFile(file: File | null): Promise<void> {
    if (!file) return;
    setError(null);
    if (file.type.startsWith("video")) {
      if (file.size > 8_000_000) {
        throw new Error("Video is too large. Please use a shorter clip.");
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Could not read this video."));
        reader.onload = () => resolve(String(reader.result || ""));
        reader.readAsDataURL(file);
      });
      setMediaDataUrl(dataUrl);
      setMediaType("video");
      return;
    }
    const name = file.name.toLowerCase();
    const heic = file.type === "image/heic" || file.type === "image/heif" || name.endsWith(".heic") || name.endsWith(".heif");
    if (heic) {
      throw new Error("This image format isn't supported for analysis yet. Please choose a JPG, PNG, or WEBP.");
    }
    if (!file.type.startsWith("image/")) {
      throw new Error("This image format isn't supported for analysis yet. Please choose a JPG, PNG, or WEBP.");
    }
    let dataUrl: string;
    try {
      dataUrl = await compressImageForAssessment(file);
    } catch {
      dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Could not read this photo."));
        reader.onload = () => resolve(String(reader.result || ""));
        reader.readAsDataURL(file);
      });
    }
    if (!dataUrl.startsWith("data:image/") || dataUrl.length > 6_000_000) {
      throw new Error("This photo is too large to attach. Choose a smaller image and try again.");
    }
    setMediaDataUrl(dataUrl);
    setMediaType("image");
  }

  async function addAdditionalPhotos(files: File[]): Promise<void> {
    setError(null);
    const room = MAX_CASE_PHOTOS - (mediaDataUrl ? 1 : 0) - additionalPhotos.length;
    if (room <= 0) throw new Error(`You can add up to ${MAX_CASE_PHOTOS} photos.`);
    const prepared: string[] = [];
    for (const file of files.slice(0, room)) {
      const name = file.name.toLowerCase();
      if (!file.type.startsWith("image/") || file.type === "image/heic" || file.type === "image/heif" || name.endsWith(".heic") || name.endsWith(".heif")) {
        throw new Error("Choose JPG, PNG, or WEBP photos.");
      }
      const dataUrl = await compressImageForAssessment(file);
      if (!dataUrl.startsWith("data:image/") || dataUrl.length > 6_000_000) {
        throw new Error("A photo is too large to attach. Choose a smaller image and try again.");
      }
      prepared.push(dataUrl);
    }
    setAdditionalPhotos((current) => [...current, ...prepared].slice(0, MAX_CASE_PHOTOS - 1));
    if (files.length > room) setError(`Only ${MAX_CASE_PHOTOS} photos can be attached. The extra photos were not added.`);
  }

  //  async function runAssessWithProgress(
  //  jobId: number,
  //  zip?: string | null,
  //  { force = false }: { force?: boolean } = {}
  //  ) {
  //  if (!force && assessInFlightRef.current === jobId) {
  //  return {
  //  ok: false as const,
  //  message: "Assessment is already in progress.",
  //  code: "IN_FLIGHT",
  //  };
  //  }
  //  assessInFlightRef.current = jobId;
  //  setAssessLoadingStep(0);
  //  setAssessLoadingZip(zip ? String(zip).slice(0, 5) : null);
  //  const timer = window.setInterval(() => {
  //  setAssessLoadingStep((s) => (s == null ? 0 : Math.min(6, s + 1)));
  //  }, 900);
  //  try {
  //  return await assessManagedJob(jobId, {
  //  force,
  //  aiAssessmentConsent: aiAssessmentConsentRef.current ?? undefined,
  //  });
  //  } finally {
  //  window.clearInterval(timer);
  //  setAssessLoadingStep(4);
  //  window.setTimeout(() => {
  //  setAssessLoadingStep(null);
  //  setAssessLoadingZip(null);
  //  }, 350);
  //  if (assessInFlightRef.current === jobId) assessInFlightRef.current = null;
  //  aiAssessmentConsentRef.current = null;
  //  }
  //  }

  async function runAssessWithProgress(
    recordId: number,
    zip?: string | null,
    {
      force = false,
      recordType = "managed_job",
    }: {
      force?: boolean;
      recordType?: "managed_job" | "pending_service_request";
    } = {}
  ) {
    const isPending =
      recordType === "pending_service_request";

    if (
      !force &&
      assessInFlightRef.current === recordId
    ) {
      console.warn(
        "[Fixera] Assessment already in progress:",
        {
          recordId,
          recordType,
        }
      );

      return {
        ok: false as const,
        message: "Assessment is already in progress.",
        code: "IN_FLIGHT",
      };
    }

    assessInFlightRef.current = recordId;

    console.log(
      "[Fixera] 🚀 Assessment START",
      {
        recordId,
        recordType,
        zip,
        force,
        isPending,
      }
    );

    setAssessLoadingStep(0);
    setInstantHazard(null);

    try {
      // ============================================================
      // PENDING SERVICE REQUEST
      // ============================================================
      if (isPending) {
        console.log(
          "[Fixera] BEFORE assessPendingServiceRequest()",
          {
            pendingServiceRequestId: recordId,
            force,
            hasConsent:
              Boolean(aiAssessmentConsentRef.current),
          }
        );

        const apiStartedAt = Date.now();

        const result =
          await assessPendingServiceRequest(
            recordId,
            {
              force,
              aiAssessmentConsent:
                (aiAssessmentConsentRef.current as any) ??
                // Retry ("Try again"): the per-run consent was cleared; reuse this session's acknowledgment.
                (hasStoredAiAck() ? prepareAiConsent() : undefined),
              onPreScreen: setInstantHazard,
            }
          );

        console.log(
          "[Fixera] AFTER assessPendingServiceRequest()",
          {
            elapsed:
              `${Date.now() - apiStartedAt}ms`,
            result,
          }
        );

        if (!result.ok) {
          console.error(
            "[Fixera] Pending assessment failed:",
            result
          );

          return result;
        }

        /*
         * Pending requests do not have a managed job yet.
         *
         * The assessment result belongs to:
         *
         * pending_service_requests.id
         *
         * so return the pending record rather than trying
         * to put it into activeJob.
         */
        return {
          ok: true as const,
          pendingServiceRequest:
            result.pendingServiceRequest,
          assessment:
            result.pendingServiceRequest?.aiAssessment,
          pricing:
            result.pricing ??
            result.pendingServiceRequest?.pricing,
          warning:
            result.warning ?? null,
          pendingServiceRequestId:
            recordId,
        };
      }

      // ============================================================
      // MANAGED JOB
      // ============================================================
      console.log(
        "[Fixera] BEFORE assessManagedJob()",
        {
          jobId: recordId,
          force,
          hasConsent:
            Boolean(aiAssessmentConsentRef.current),
        }
      );

      const apiStartedAt = Date.now();

      const result = await assessManagedJob(
        recordId,
        {
          force,
          aiAssessmentConsent:
            (aiAssessmentConsentRef.current as any) ??
            (hasStoredAiAck() ? prepareAiConsent() : undefined),
          onPreScreen: setInstantHazard,
        }
      );

      console.log(
        "[Fixera] AFTER assessManagedJob()",
        {
          elapsed:
            `${Date.now() - apiStartedAt}ms`,
          result,
        }
      );

      return result;
    } catch (error) {
      console.error(
        "[Fixera] Assessment ERROR:",
        {
          recordId,
          recordType,
          error,
        }
      );

      return {
        ok: false as const,
        code: "ASSESSMENT_UNAVAILABLE",
        message:
          error instanceof Error
            ? error.message
            : "We could not complete the assessment. Please try again.",
      };
    } finally {
      console.log(
        "[Fixera] Assessment FINALLY:",
        {
          recordId,
          recordType,
        }
      );

      window.setTimeout(() => {
        setAssessLoadingStep(null);
      }, 350);

      if (
        assessInFlightRef.current === recordId
      ) {
        assessInFlightRef.current = null;
      }

      aiAssessmentConsentRef.current = null;
    }
  }


  function cancelAiAssessmentAck() {
    if (aiAckBusy) return;
    setAiAckOpen(false);
    setAiAckChecked(false);
    setAiAckError(null);
    pendingAiRunRef.current = null;
  }

  function aiAckStorageKey() {
    return `fixbridge-ai-ack:${user.id}`;
  }

  function hasStoredAiAck() {
    try {
      return sessionStorage.getItem(aiAckStorageKey()) === "1";
    } catch {
      return false;
    }
  }

  function markStoredAiAck() {
    try {
      sessionStorage.setItem(aiAckStorageKey(), "1");
    } catch {
      // ignore
    }
  }

  function prepareAiConsent() {
    if (!aiAssessmentConsentRef.current) {
      aiAssessmentConsentRef.current = {
        assessmentInvocationId: crypto.randomUUID(),
        consents: { AI_ASSESSMENT_ACK: true },
      };
    }
    return aiAssessmentConsentRef.current;
  }

  function scrollToAiAssessment() {
    if (typeof window === "undefined") return;
    const run = () => {
      document.getElementById("ai-assessment-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.requestAnimationFrame(run);
    window.setTimeout(run, 80);
  }

  function showAiAssessmentScreen() {
    setAssessmentMsg(null);
    setAssessLoadingStep(0);
    setAssessmentMode("diy");
    if (step !== "assessment" || reportPath !== "ai") {
      navigateTo({
        role: "homeowner",
        tab: "report",
        reportStep: "assessment",
        reportPath: "ai",
        jobId: activeJob?.id ?? null,
      });
    }
    scrollToAiAssessment();
  }

  function requestAiAssessment(run?: () => Promise<void>) {
    // Without HomeCare Pro, offer the upgrade instead of starting (or creating) anything.
    if (!hasHomeCarePro) {
      setUpgradePromptOpen(true);
      return;
    }
    const next = run ?? (() => submitIssue("ai"));
    if (hasStoredAiAck()) {
      prepareAiConsent();
      const prop = properties.find((p) => p.id === propertyId);
      if (activeJob || (description.trim() && prop?.zip?.trim())) {
        showAiAssessmentScreen();
      }
      void next();
      return;
    }
    setAiAckChecked(false);
    setAiAckError(null);
    pendingAiRunRef.current = next;
    setAiAckOpen(true);
  }

  async function confirmAiAssessmentAck() {
    if (!aiAckChecked || aiAckBusy || aiAckSaveRef.current) return;
    aiAckSaveRef.current = true;
    setAiAckBusy(true);
    setAiAckError(null);
    const invocationId = crypto.randomUUID();
    const consents = { AI_ASSESSMENT_ACK: true as const };
    try {
      const saved = await recordConsentAction({
        actionKey: "AI_ASSESSMENT",
        consents,
        jobId: activeJob?.id,
      });
      if (!saved.ok) {
        setAiAckError("We couldn't save your acknowledgment. Please try again.");
        return;
      }
      aiAssessmentConsentRef.current = { assessmentInvocationId: invocationId, consents };
      markStoredAiAck();
      const run = pendingAiRunRef.current;
      pendingAiRunRef.current = null;
      setAiAckOpen(false);
      setAiAckChecked(false);
      const prop = properties.find((p) => p.id === propertyId);
      const canShowAssessment = Boolean(activeJob || (description.trim() && prop?.zip?.trim()));
      if (canShowAssessment) showAiAssessmentScreen();
      void run?.();
    } catch {
      setAiAckError("We couldn't save your acknowledgment. Please try again.");
    } finally {
      setAiAckBusy(false);
      aiAckSaveRef.current = false;
    }
  }

  function scrollReportToTop() {
    if (typeof window === "undefined") return;
    window.scrollTo({ top: 0, behavior: "smooth" });
    document.querySelector("main")?.scrollTo?.({ top: 0, behavior: "smooth" });
  }

  function openAssessmentFlow(reportPathValue: "ai" | "experts" = "ai") {
    setAssessmentMsg(null);
    setAssessLoadingStep(0);
    if (reportPathValue === "ai") {
      setAssessmentMode("diy");
    }
    navigateTo({
      role: "homeowner",
      tab: "report",
      reportStep: "assessment",
      reportPath: reportPathValue,
      jobId: null,
    });
    scrollReportToTop();
  }

  function returnToIntakeDetails() {
    setAssessLoadingStep(null);
    navigateTo({
      role: "homeowner",
      tab: "report",
      reportStep: "intake",
      intakePhase: "details",
      reportPath: reportPath ?? "ai",
      jobId: null,
    });
    scrollReportToTop();
  }

  async function submitIssue(path: "ai" | "experts") {
    if (!description.trim()) {
      alert("Please describe the issue first.");
      setError("Please describe the issue first.");
      return;
    }

    const resolvedTrade = resolveRequestTradeId(requestSystemId, description);
    const resolvedLocation = resolveServiceLocation(issueArea, description);
    if (!requestSystemId) {
      setRequestSystemId(resolvedTrade);
      setCategory(tradeToCategory(resolvedTrade));
    }
    if (!issueArea) {
      setIssueArea(resolvedLocation);
    }

    const category = tradeToCategory(resolvedTrade);
    const fullDescription = `${description.trim()}${formatAdaptiveAnswersNote(resolvedTrade, adaptiveAnswers)}`;

    if (!propertyId) {
      setModalAddressLine1("");
      setModalCity("");
      setModalState("");
      setModalZip("");
      setModalActionAfterSave(path);
      setShowAddAddressModal(true);
      return;
    }

    const prop = properties.find((p) => p.id === propertyId);
    if (!prop) {
      alert("Property not found. Please select a valid property.");
      return;
    }

    if (!prop.zip || !prop.zip.trim()) {
      // Prompt for ZIP code
      setShowZipPromptPropertyId(prop.id);
      setZipPromptInput("");
      setZipPromptAction(path);
      return;
    }

    setBusy(true);
    setError(null);
    setAssessmentMsg(null);
    const startedAt = typeof performance !== "undefined" ? performance.now() : 0;
    const propZip = properties.find((p) => p.id === propertyId)?.zip || null;
    if (path === "ai") {
      openAssessmentFlow("ai");
    } else {
      setAssessmentMode("expert");
      setReportPath("experts");
      setHireScreenOpen(true);
      setAssessLoadingStep(null);
      navigateTo({
        role: "homeowner",
        tab: "report",
        reportStep: "assessment",
        reportPath: "experts",
        jobId: null,
      });
      markHirePerf("hire_professional_page_init", startedAt);
      scrollReportToTop();
    }
    try {
      const code = partnerCode.trim().toUpperCase();
      const usePartner = Boolean(code);
      const created = await createManagedJob({
        intent: path === "experts" ? "hire" : "ai",
        category,
        title: serviceRequestTitle(resolvedLocation, resolvedTrade),
        description: fullDescription,
        propertyId: propertyId || undefined,
        equipmentKey: equipmentKey || undefined,
        serviceTiming: path === "experts" ? serviceTiming : "weekday",
        preferredDate: path === "experts" ? preferredDate || undefined : undefined,
        preferredTimeSlot: path === "experts" ? preferredTimeSlot : undefined,
        mediaDataUrl,
        mediaDataUrls: additionalPhotos,
        mediaType,
        contactName: user.name,
        contactPhone: user.phone || "",
        propertyPurpose: path === "experts" ? propertyPurpose : undefined,
        transactionStage: path === "experts" ? transactionStage : undefined,
        partnerCode: usePartner ? code : undefined,
        referringName: usePartner && partnerInfo ? partnerInfo.name : undefined,
        referringCompany: usePartner && partnerInfo ? partnerInfo.company || undefined : undefined,
        referralSource: usePartner ? "partner_code" : undefined,
        customerPartnerStatusConsent: usePartner ? partnerConsent : false,
        discountCode:
          path === "experts" && discountCode.trim()
            ? discountCode.trim().toUpperCase()
            : undefined,
        cityStateZip: properties.find((p) => p.id === propertyId)
          ? [properties.find((p) => p.id === propertyId)?.city, properties.find((p) => p.id === propertyId)?.state, properties.find((p) => p.id === propertyId)?.zip].filter(Boolean).join(", ")
          : undefined,
      });
      // if (!created.ok || !created.job) {
      //   setError(created.message || "Could not submit issue.");
      //   setHireScreenOpen(false);
      //   if (path === "ai" || path === "experts") returnToIntakeDetails();
      //   return;
      // }
      if (!created.ok) {
        setError(created.message || "Could not submit issue.");
        setHireScreenOpen(false);
        if (path === "ai" || path === "experts") returnToIntakeDetails();
        return;
      }

      if (created.type === "pending_service_request") {
        const pendingId = Number(created.pendingServiceRequestId);

        if (!Number.isFinite(pendingId) || pendingId <= 0) {
          console.error("[Fixera] Invalid pending service request ID:", created.pendingServiceRequestId);
          setError("Your request was saved, but we could not start the assessment.");
          setHireScreenOpen(false);
          return;
        }

        console.log("[Fixera] Pending service request CREATED:", pendingId);

        if (path === "experts") {
          const loaded = await getPendingProfessionalRequest(pendingId);
          const request = loaded.ok && loaded.pendingServiceRequest
            ? loaded.pendingServiceRequest
            : (created.pendingServiceRequest as PendingProfessionalRequest | undefined);
          if (!request) {
            setError("Your professional request was saved, but it could not be reopened.");
            return;
          }

          setPendingServiceRequestId(pendingId);
          setPendingAssessment({
            ok: true,
            pendingServiceRequestId: pendingId,
            pendingServiceRequest: request,
          } as PendingAssessmentSuccess);
          setActiveJob(null);
          setSelectedJobId(null);
          setHireScreenOpen(false);
          setAssessmentMode("expert");
          setReportPath("experts");
          setStep("assessment");
          setTab("report");
          navigateTo({
            role: "homeowner",
            tab: "report",
            reportStep: "assessment",
            reportPath: "experts",
            jobId: null,
          });
          scrollReportToTop();
          await refresh();
          return;
        }

        setPendingServiceRequestId(pendingId);
        setPendingAssessment(null);
        setActiveJob(null);
        setSelectedJobId(null);
        setHireScreenOpen(false);
        setAssessmentMode(path === "experts" ? "expert" : "diy");
        setReportPath(path);

        try {
          sessionStorage.removeItem("fixbridge-partner-intake");
          clearIntakeDraft();
          setHasIntakeDraft(false);
          // A submitted request must not leave its service / room selected for the next one: the old
          // choice won over the new description (a sink request was filed as Electrical).
          setRequestSystemId("");
          setIssueArea("");
          setAdaptiveAnswers({});
          setIntakeDraftSavedAt(null);
        } catch {
          // ignore
        }

        console.log("[Fixera] Starting pending Fixera assessment:", pendingId);

        const assessed = await runAssessWithProgress(
          pendingId,
          propZip,
          { recordType: "pending_service_request" }
        );

        console.log("[Fixera] Pending Fixera assessment RESULT:", assessed);

        if (!assessed.ok) {
          if (assessed.code === "HOMECARE_PLAN_REQUIRED") {
            setPendingServiceRequestId(pendingId);
            setPendingAssessment(null);
            setUpgradePromptOpen(true);
            return;
          }
          setAssessmentMsg(normalizeAssessmentMessage(assessed.message));
          setPendingAssessment(null);
          return;
        }

        setPendingAssessment(assessed as PendingAssessmentSuccess);
        setPendingServiceRequestId(pendingId);
        setAssessmentMsg(assessed.warning || assessed.pricing?.message || null);
        setAssessmentMode(path === "experts" ? "expert" : "diy");
        setReportPath(path);
        navigateTo({
          role: "homeowner",
          tab: "report",
          reportStep: "assessment",
          reportPath:
            path === "experts"
              ? "experts"
              : "ai",
          jobId: null,
        });
        return;
      }
      try {
        sessionStorage.removeItem("fixbridge-partner-intake");
        clearIntakeDraft();
        setHasIntakeDraft(false);
        // A submitted request must not leave its service / room selected for the next one: the old
        // choice won over the new description (a sink request was filed as Electrical).
        setRequestSystemId("");
        setIssueArea("");
        setAdaptiveAnswers({});
        setIntakeDraftSavedAt(null);
        // Keep code applied for this session in case they file another job;
        // clear intake flag only.
      } catch {
        // ignore
      }
      setActiveJob(created.job);
      setAssistantHandoffIntent(null);
      setReportPath(path);
      setSelectedJobId(created.job.id);
      if (path === "experts") {
        setAssessmentMode("expert");
        setHireScreenOpen(true);
        setBusy(false);
        markHirePerf("dispatch_create", startedAt);
        void (async () => {
          markHirePerf("assessment_fetch");
          const assessed = await runAssessWithProgress(created.job!.id, propZip);
          markHirePerf("assessment_fetch", startedAt);
          if (!assessed.ok || !assessed.job) {
            setAssessmentMsg(normalizeAssessmentMessage(assessed.message));
          } else {
            setActiveJob(assessed.job);
            setAssessmentMsg(assessed.warning || assessed.pricing?.message || null);
          }
          void refresh();
        })();
        return;
      }
      const assessed = await runAssessWithProgress(created.job.id, propZip);
      if (!assessed.ok || !assessed.job) {
        setAssessmentMsg(normalizeAssessmentMessage(assessed.message));
        setActiveJob(created.job);
      } else {
        setActiveJob(assessed.job);
        setAssessmentMsg(
          assessed.warning ||
          assessed.pricing?.message ||
          null
        );
      }
      setAssessmentMode("diy");
      await refresh();
    } catch (error) {
      console.error("[Fixera] Could not create or open the repair request", { path, error });
      setHireScreenOpen(false);
      setAssessmentMsg(null);
      setError("We couldn't finish opening this request. Your details are still in the form. Check My Requests before trying again.");
      if (path === "experts") {
        setAssessmentMode("expert");
        setReportPath("experts");
        returnToIntakeDetails();
      }
    } finally {
      setBusy(false);
    }
  }

  function goToExperts() {
    if (!description.trim()) {
      alert("Please describe the issue first.");
      setError("Please describe the issue first.");
      return;
    }
    if (!propertyId) {
      setModalAddressLine1("");
      setModalCity("");
      setModalState("");
      setModalZip("");
      setModalActionAfterSave("experts");
      setShowAddAddressModal(true);
      return;
    }
    const prop = properties.find((p) => p.id === propertyId);
    if (!prop) {
      alert("Property not found. Please select a valid property.");
      return;
    }
    if (!prop.zip || !prop.zip.trim()) {
      setShowZipPromptPropertyId(prop.id);
      setZipPromptInput("");
      setZipPromptAction("experts");
      return;
    }
    setError(null);
    setReportPath("experts");
    setStep("experts");
    markHirePerf("hire_professional_page_init");
  }

  async function payFee() {
    if (!activeJob) return;
    const prop = properties.find((p) => p.id === activeJob.propertyId);
    if (prop) {
      const isMissingAddress = !prop.addressLine1?.trim() || !prop.city?.trim() || !prop.state?.trim() || !prop.zip?.trim();
      if (isMissingAddress) {
        setShowAddressPromptPropertyId(prop.id);
        setAddressPromptLine1(prop.addressLine1 || "");
        setAddressPromptLine2(prop.addressLine2 || "");
        setAddressPromptCity(prop.city || "");
        setAddressPromptState(prop.state || "");
        setAddressPromptZip(prop.zip || "");
        setAddressPromptJobId(activeJob.id);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const r = await payDispatchFee(
        activeJob.id,
        dispatchCouponPreview?.code || activeJob.discountCode || undefined
      );
      if (!r.ok) {
        setError(r.message || "Payment failed.");
        return;
      }
      if (r.url) {
        window.location.href = r.url;
        return;
      }
      setError("Stripe checkout could not be started. Check payment configuration.");
    } finally {
      setBusy(false);
    }
  }

  const baseDispatchFee =
    activeJob?.visitFeeAmount ??
    activeJob?.pricing?.contractor_visit_fee ??
    125;
  const dispatchHoldAmount = dispatchCouponPreview?.discountedAmount ?? baseDispatchFee;

  async function sendDiyChatMessage(forcedText?: string, opts?: { safetyAccepted?: boolean }) {
    const text = (forcedText ?? diyChatInput).trim();
    if (!text || !activeJob) return;
    if (requireSafetyConfirmation(() => void sendDiyChatMessage(text))) {
      setDiyChatInput(text);
      return;
    }
    // Right after the homeowner accepts, `diySafetyAccepted` in this render is still false.
    if (!diySafetyAccepted && !opts?.safetyAccepted) {
      setDiyChatInput(text);
      await openDiySafetyModal("chat", text);
      return;
    }
    setDiyChatInput("");
    setDiyChatBusy(true);

    const newUserMessage: ChatMessage = { role: "user", content: text };
    const updatedMessages = [...diyChatMessages, newUserMessage];
    setDiyChatMessages(updatedMessages);

    try {
      const category = activeJob.category || "general";
      const desc = activeJob.description || "";
      const tools = assessmentStringList(activeJob.aiAssessment?.tools_required).join(", ") || "None";
      const materials = assessmentStringList(activeJob.aiAssessment?.materials_needed).join(", ") || "None";
      const guide = activeJob.aiAssessment?.diy_guide_steps?.[diyStepIndex];
      const steps = (activeJob.aiAssessment?.diy_steps || []).map((s, idx) => `${idx + 1}. ${s}`).join("\n") || "No steps generated.";

      const jobProperty =
        properties.find((p) => p.id === activeJob.propertyId) ||
        properties.find((p) => p.id === primaryPropertyId) ||
        primaryProperty ||
        null;
      const jobHealth = normalizeHealthProfile(jobProperty?.healthProfile as PropertyHealthProfile | null);
      const passportContext = hasHomeCarePro
        ? buildPassportAiContext(jobProperty, jobHealth)
          .split("\n")
          .filter((line) => {
            const hay = `${category} ${line}`.toLowerCase();
            if (/plumb/.test(category.toLowerCase())) return /plumb|water|heater|property:|address:/.test(hay);
            if (/hvac|heat|cool/.test(category.toLowerCase())) return /hvac|heat|cool|filter|furnace|property:|address:/.test(hay);
            if (/electr/.test(category.toLowerCase())) return /electr|panel|property:|address:/.test(hay);
            return /property:|address:|type:|built:/.test(line.toLowerCase());
          })
          .slice(0, 8)
          .join("\n")
        : null;

      const systemContext: ChatMessage = {
        role: "user",
        content: `Instructions: You are a friendly, helpful home-repair AI coach helping the homeowner clarify the step-by-step DIY Action Plan generated for their issue.
Here is the context of the repair issue they are trying to solve:
- Category: ${category}
- Subcategory: ${activeJob.serviceSubcategory || activeJob.aiAssessment?.service_subcategory || "unspecified"}
- Description: "${desc}"
- Current step: ${guide?.title || `Step ${diyStepIndex + 1}`}
- Current instruction: ${guide?.instruction || "not started"}
- Required Tools: ${tools}
- Materials Needed: ${materials}

Relevant property context:
${passportContext || "No extra property context for this step."}

Instructions/Steps:
${steps}

Your role is to clarify the current step. Do not silently rewrite the repair plan. If the diagnosis looks wrong, offer an "Update repair plan" option and wait for confirmation.
CRITICAL SAFETY INSTRUCTION: If the user describes a dangerous situation (e.g. gas leak, electrical sparks, structural collapse) or asks to do something unsafe, immediately tell them to STOP and hire a professional (using the "Hire a Professional" option in FixBridge).`
      };

      const ackContext: ChatMessage = {
        role: "assistant",
        content: "Understood. I will act as their home-repair AI coach and help them clarify the steps safely."
      };

      const payloadMessages = [systemContext, ackContext, ...updatedMessages];
      const result = await chatWithAi(payloadMessages, { jobId: activeJob.id });

      if (result.riskLevel === "red" || result.escalated) {
        setActiveJob((prev) =>
          prev
            ? {
              ...prev,
              diyRiskLevel: "red",
              aiAssessment: prev.aiAssessment
                ? { ...prev.aiAssessment, diy_risk_level: "red", safe_diy_allowed: false, diy_steps: [], diy_guide_steps: [] }
                : prev.aiAssessment,
            }
            : prev
        );
        setDiyIsGuided(false);
      }

      if (result.userStopRequested) {
        setDiyUserStopActive(true);
        setDiyIsGuided(false);
      }

      if (result.reply) {
        setDiyChatMessages([...updatedMessages, { role: "assistant", content: result.reply }]);
      } else if (result.code === "DIY_SAFETY_ACKNOWLEDGMENT_REQUIRED") {
        // The question is sent again once the notice is accepted; don't show it twice.
        setDiyChatMessages(diyChatMessages);
        setDiySafetyAccepted(false);
        await openDiySafetyModal("chat", text);
      } else {
        setDiyChatMessages([...updatedMessages, { role: "assistant", content: result.error || "Sorry, I encountered an error. Please try again." }]);
      }
    } catch (err) {
      setDiyChatMessages([...updatedMessages, { role: "assistant", content: "Network error. Please try again." }]);
    } finally {
      setDiyChatBusy(false);
    }
  }

  const sidebarNav = (
    <nav className="flex flex-col gap-4 p-3">
      <div className="px-2 pb-1">
        <p className="[font-family:'Barlow_Condensed',sans-serif] text-xl font-black uppercase tracking-tight text-foreground">
          {brand.productName}
        </p>
      </div>
      {NAV_SECTIONS.map((section, si) => (
        <div key={section.label || `top-${si}`} className="space-y-1">
          {section.label ? (
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              {section.label}
            </p>
          ) : null}
          {section.items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                navigateTab(item.id);
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${tab === resolveNavTab(item.id) ||
                (item.id === "property" && (tab === "properties" || tab === "property")) ||
                (item.id === "property-care" && tab === "property-care")
                ? "bg-[#FF4D1C] text-white shadow-sm"
                : "text-foreground hover:bg-muted"
                }`}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      ))}
      <div className="mx-2 border-t border-border" />
      <div className="space-y-1">
        <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Account
        </p>
        {FOOTER_NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              navigateTab(item.id);
            }}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${tab === resolveNavTab(item.id) || (item.id === "settings" && tab === "profile")
              ? "bg-[#FF4D1C] text-white"
              : "text-foreground hover:bg-muted"
              }`}
          >
            <item.icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );

  const comingSoon = (title: string, blurb: string) => (
    <section className="mx-auto max-w-2xl rounded-[1.5rem] border border-dashed border-border bg-card/80 px-6 py-12 text-center">
      <h1 className="[font-family:'Barlow_Condensed',sans-serif] text-3xl font-black uppercase">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{blurb}</p>
      <button
        type="button"
        onClick={() => openRequestService()}
        className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-primary px-4 py-3 text-sm font-semibold text-white"
      >
        <PlusCircle size={16} /> Request Service
      </button>
    </section>
  );

  const entitlementReady = user.homeCareSubscription != null;
  const goProPromoCard = entitlementReady && !hasHomeCarePro && !homeCareSub?.paymentIssue && (
    <div className="mx-3.5 my-3 rounded-xl border border-border/80 bg-muted/30 p-4 text-left">
      <p className="text-xs font-semibold text-foreground">HomeCare Pro</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        Year-round home management — maintenance calendar, document vault, priority routing, and more.
      </p>
      <button
        type="button"
        onClick={() => navigateTab("go-pro")}
        className="mt-3 inline-flex w-full items-center justify-center rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-muted"
      >
        View Plans
      </button>
    </div>
  );

  // RED / professional-only result: show one clear path (safety → brief → book a pro), no DIY UI.
  const isRedResult = Boolean(activeJob) && (getHomeownerDiyRisk(activeJob) === "red" || activeJob?.aiAssessment?.output_mode === "pro_brief" || activeJob?.aiAssessment?.output_mode === "emergency");
  const isEmergencyResult = Boolean(activeJob) && (activeJob?.aiAssessment?.output_mode === "emergency" || activeJob?.aiAssessment?.diy_safety?.decision === "emergency");

  return (
    <ProFeatureProvider
      planCode={user.planCode}
      homeCareSubscription={user.homeCareSubscription}
      entitlementReady={user.homeCareSubscription != null}
      onManageBilling={handleManageBilling}
      busy={checkoutBusy}
      onUpgrade={handleAuthenticatedCheckout}
      onProActivated={handleProActivated}
    >
      <div className="min-h-screen bg-background text-foreground">
        {/* Mobile top bar - title + quick actions; full nav lives in bottom bar */}
        <header className="sticky top-0 z-40 flex items-center justify-between border-b border-border bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-1">
            {canBack && <AppBackButton onBack={goBack} className="-ml-1 shrink-0" />}
            <div className="min-w-0">
              <AppLogo onHome={goHome} variant="auth" className="mb-0.5" />
              <p className="truncate text-[10px] text-muted-foreground">{user.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {entitlementReady && !hasHomeCarePro && !homeCareSub?.paymentIssue && (
              <button
                type="button"
                onClick={() => navigateTab("go-pro")}
                className="inline-flex items-center gap-1 rounded-full bg-[#FF6B2C] px-2.5 py-1 text-xs font-semibold text-white shadow-sm"
              >
                <Sparkles className="h-3 w-3" />
                HomeCare
              </button>
            )}
            <NotificationBell
              unreadCount={unreadNotifications}
              onRefreshCounts={refreshComms}
              onNavigate={handleNotificationNavigate}
            />
          </div>
        </header>

        <div className="lg:flex lg:min-h-screen">
          {/* Desktop left sidebar */}
          <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-card lg:flex">
            <div className="border-b border-border px-4 py-4 flex items-center gap-3">
              {user.photoDataUrl ? (
                <img src={user.photoDataUrl} alt="Avatar" className="h-9 w-9 rounded-full object-cover border border-border" />
              ) : (
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-foreground text-sm font-bold border border-border">
                  {String(user.name || "U").slice(0, 1).toUpperCase()}
                </div>
              )}
              <div>
                <AppLogo onHome={goHome} variant="auth" className="mb-0.5" />
                <p className="text-[10px] text-muted-foreground leading-none">Homeowner | {user.name}</p>
                {hasHomeCarePro ? (
                  <div className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[#FF6B2C]/35 bg-[#FF6B2C]/10 px-2 py-0.5">
                    <Sparkles className="h-3 w-3 text-[#FF6B2C]" aria-hidden />
                    <span className="text-[10px] font-semibold text-[#FF6B2C]">HomeCare Pro Member</span>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto">
              {sidebarNav}
              {goProPromoCard}
            </div>
            <div className="space-y-1 border-t border-border p-3">
              <button type="button" onClick={onToggleDark} className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm hover:bg-muted">
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                {isDark ? "Light mode" : "Dark mode"}
              </button>
              <button type="button" onClick={onLogout} className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm hover:bg-muted">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          </aside>

          <main className="min-w-0 flex-1 px-4 py-6 pb-24 lg:px-8 lg:pb-6">
            {error && (
              <div className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                {error}
              </div>
            )}

            {tab === "overview" && (
              <div className="space-y-6">
                {hasIntakeDraft ? (
                  <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-primary/5 px-4 py-3">
                    <p className="text-sm font-medium">You have an unfinished service request.</p>
                    <button
                      type="button"
                      onClick={resumeIntakeDraft}
                      className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white"
                    >
                      Continue Request
                    </button>
                  </div>
                ) : null}
                {savedPendingRequests.length > 0 ? (
                  <motion.section
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mx-auto max-w-5xl overflow-hidden rounded-[1.5rem] border border-[#FF4D1C]/20 bg-gradient-to-br from-[#FFF8F4] via-white to-[#F3FAF8] shadow-sm dark:from-[#2a1812] dark:via-card dark:to-[#142a28]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#FF4D1C]/10 px-5 py-4 sm:px-6">
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-xl bg-[#FF4D1C]/10 text-[#FF4D1C]">
                          <Clock className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#FF4D1C]">Saved service requests</p>
                          <h2 className="mt-0.5 text-base font-bold">Pick up where you left off</h2>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Your Fixera assessment stays saved until you choose a path.
                          </p>
                        </div>
                      </div>
                      <span className="rounded-full bg-[#FF4D1C]/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#FF4D1C]">
                        {savedPendingRequests.length} open
                      </span>
                    </div>
                    <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                      {savedPendingRequests.map((request) => (
                        <button
                          key={request.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void reopenPendingServiceRequest(request.id)}
                          className="group rounded-2xl border border-border/70 bg-background/80 p-4 text-left transition hover:-translate-y-0.5 hover:border-[#FF4D1C]/40 hover:shadow-md disabled:opacity-60"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold">{request.title || request.category || "Service request"}</p>
                              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                {request.description || "Saved Fixera service request"}
                              </p>
                            </div>
                            <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-[#FF4D1C] transition-transform group-hover:translate-x-0.5" />
                          </div>
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-semibold capitalize">
                              {String(request.selectedAction || "").toLowerCase() === "hire"
                                ? "Hire request saved"
                                : request.assessmentStatus === "ready" ? "Assessment ready" : "Assessment saved"}
                            </span>
                            <span className="rounded-full bg-muted px-2 py-1 text-[10px] font-semibold">
                              Request #{request.id}
                            </span>
                            <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${formatPendingTimeLeft((request as any).checkoutExpiresAt ?? (request as any).checkout_expires_at, pendingExpiryNow) === "Expired" ? "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-200" : "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"}`}>
                              {formatPendingTimeLeft((request as any).checkoutExpiresAt ?? (request as any).checkout_expires_at, pendingExpiryNow)}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </motion.section>
                ) : null}
                <HomeownerOverview
                  userName={user.name || "there"}
                  property={primaryProperty}
                  health={healthProfile}
                  jobs={primaryPropertyJobs}
                  quotesWaiting={countQuotesWaiting(primaryPropertyJobs)}
                  onRequestService={() => openRequestService()}
                  onOpenJob={(id) => openJobsSegment("active", id)}
                  onOpenHealth={() => openPropertyCare("passport")}
                  onOpenProperty={() => navigateTab("properties")}
                  onOpenPropertyPicker={() => setPropertyPickerOpen(true)}
                  onOpenQuotes={() => openJobsSegment("quotes")}
                  onOpenHomeUpdates={() => openPropertyCare("recommendations")}
                  onOpenServices={(offeringId) => {
                    if (offeringId) window.sessionStorage.setItem("fixbridge.serviceOffering", offeringId);
                    else window.sessionStorage.removeItem("fixbridge.serviceOffering");
                    navigateTab("services");
                  }}
                />
                <div className="mx-auto max-w-5xl">
                  <HomeownerHomeUpdates
                    property={primaryProperty}
                    health={healthProfile}
                    jobs={primaryPropertyJobs}
                    busy={busy}
                    compact
                    onSaveHealth={async (next) => {
                      if (!primaryProperty?.id) return;
                      await saveHealthProfile(primaryProperty.id, next);
                    }}
                    onRequestService={(prefill) => openRequestService(prefill)}
                    onOpenProperty={() => navigateTab("properties")}
                  />
                </div>
              </div>
            )}

            {tab === "services" && (
              <HomeownerServicesPage
                property={primaryProperty}
                initialOfferingId={typeof window !== "undefined" ? window.sessionStorage.getItem("fixbridge.serviceOffering") : null}
                onRequestService={(prefill) => {
                  const service = prefill?.service as HomeownerService | undefined;

                  // Keep Hire a Professional on the same Request Service intake so the
                  // homeowner can describe the issue and upload photos/videos before
                  // the professional request is created. The previous direct flow
                  // created the pending request immediately and jumped to the
                  // Professional Service Request screen, which skipped the media UI.
                  openRequestService({
                    service,
                    description: prefill?.description,
                  });

                  if (prefill?.intent === "hire") {
                    setReportPath("experts");
                    setAssessmentMode("expert");
                    setIntakePhase("describe");
                    return;
                  }

                  // Request a Service and Try DIY keep the normal Fixera path.
                  setReportPath("ai");
                  setAssessmentMode("diy");
                  setIntakePhase("describe");
                }}
                onOpenHomeCare={() => navigateTab("go-pro")}
              />
            )}

            {tab === "property-care" && (
              <HomeownerPropertyCare
                properties={properties}
                jobs={jobs}
                propertiesLoading={propertiesLoading}
                busy={false}
                initialSection={careSection}
                initialPropertyId={primaryPropertyId}
                onSaveHealth={saveHealthProfile}
                onSaveProperty={saveProperty}
                onRefresh={refresh}
                onAddProperty={addHealthProperty}
                onPropertySelect={selectPrimaryProperty}
                onRequestService={(prefill) => openRequestService(prefill)}
                onOpenJob={(id) => {
                  setSelectedJobId(id);
                  setTab("jobs");
                }}
              />
            )}

            {tab === "more" && (
              <HomeownerMoreMenu
                userName={user.name || "Homeowner"}
                planCode={user.planCode}
                isPro={hasHomeCarePro}
                isDark={isDark}
                onNavigate={navigateTab}
                onToggleDark={onToggleDark}
                onLogout={onLogout}
                onGoPro={() => navigateTab("go-pro")}
                goProBusy={checkoutBusy}
                showGoPro={entitlementReady && !hasHomeCarePro && !homeCareSub?.paymentIssue}
              />
            )}

            {tab === "inbox" && (
              <HomeownerInboxPanel
                jobs={jobs}
                onOpenJob={(id) => openJobsSegment("active", id)}
                onNavigateNotification={handleNotificationNavigate}
                initialConversationId={inboxConversationId}
                onRefreshCounts={refreshComms}
                unreadMessages={unreadMessages}
                unreadNotifications={unreadNotifications}
              />
            )}

            {tab === "protection" && (
              <HomeownerHomeProtection userEmail={user.email} userId={user.id} />
            )}
            {tab === "refer-earn" && <HomeownerReferEarn referredByCode={user.referredByCode} />}
            {tab === "documents" &&
              (hasHomeCarePro ? (
                <HomeownerDocumentsPanel
                  jobs={jobs}
                  properties={properties}
                  onOpenJob={(id) => {
                    setSelectedJobId(id);
                    setTab("jobs");
                  }}
                />
              ) : (
                <ProLockedShell
                  feature="document_vault"
                  onUnlock={() => promptProUpgrade("document_vault", "documents")}
                />
              ))}
            {tab === "payments" && (
              <HomeownerPaymentsPanel
                jobs={jobs}
                properties={properties}
                onOpenJob={(id) => {
                  setSelectedJobId(id);
                  setTab("jobs");
                }}
              />
            )}
            {tab === "messages" && (
              <HomeownerInboxPanel
                jobs={jobs}
                onOpenJob={(id) => openJobsSegment("active", id)}
                onNavigateNotification={handleNotificationNavigate}
                initialConversationId={inboxConversationId}
                onRefreshCounts={refreshComms}
                unreadMessages={unreadMessages}
                unreadNotifications={unreadNotifications}
              />
            )}
            {tab === "assistant" && (
              <HomeAssistantPanel
                properties={properties}
                propertyId={typeof propertyId === "number" ? propertyId : primaryPropertyId}
                jobs={jobs}
                onStartReport={() => openRequestService()}
                onOpenRecurring={() => setTab("property-care")}
                onOpenJob={(id) => {
                  setSelectedJobId(id);
                  setTab("jobs");
                }}
              />
            )}
            {tab === "help" && (
              <HomeownerSupportPanel channel="help" user={user} properties={properties} jobs={jobs} />
            )}

            {tab === "go-pro" && (
              <div className="rounded-[1.75rem] bg-[#F3F4F6] px-4 py-8 dark:bg-muted/30 sm:px-6">
                <HomeownerGoProPlans
                  currentPlanCode={user.planCode}
                  busy={checkoutBusy}
                  isAuthenticated
                  onAuthenticatedCheckout={handleAuthenticatedCheckout}
                  onSelectPlan={handleSelectGoProPlan}
                  onPlansLoaded={(cards) => {
                    setGoProPlans(cards);
                    setDiyUnlockCodes(
                      cards.filter((c) => c.unlocksDiy).map((c) => c.planCode)
                    );
                  }}
                  onSubscribeSuccess={(u) => onUserUpdated?.(u)}
                  checkPricingUpdates
                  showFeatureMatrix
                />
                {error ? <p className="mt-4 text-center text-sm text-red-600">{error}</p> : null}
              </div>
            )}

            <SubscriptionSuccessModal
              open={Boolean(showSubscriptionSuccess)}
              plan={successPlanCard}
              activating={Boolean(subscriptionActivating)}
              onClose={() => onDismissSubscriptionSuccess?.()}
              onViewFeatures={() => {
                setTab("go-pro");
                onDismissSubscriptionSuccess?.();
              }}
            />

            <SafetyConcernModal
                open={safetyConcernOpen}
                safety={activeJob?.aiAssessment?.diy_safety}
                stepCount={activeJob?.aiAssessment?.withheld_step_count}
                busy={safetyConcernBusy}
                onContinue={() => void answerSafetyConcern("continue")}
                onHireProfessional={() => void answerSafetyConcern("hire_professional")}
                onClose={() => {
                  setSafetyConcernOpen(false);
                  afterSafetyConfirmRef.current = null;
                }}
              />
            {diyConsentOpen ? (
              <DiySafetyStartModal
                open={diyConsentOpen}
                busy={diyConsentBusy}
                judgmentChecked={diyJudgmentChecked}
                abilityChecked={diyAbilityChecked}
                onJudgmentChange={setDiyJudgmentChecked}
                onAbilityChange={setDiyAbilityChecked}
                onClose={() => {
                  setDiyConsentOpen(false);
                  setDiyConsentAfter(null);
                  setPendingDiyChatText(null);
                }}
                onRequestProfessional={requestProfessionalFromDiyModal}
                onStartGuidedDiy={() => void confirmDiySafetyConsent()}
              />
            ) : null}
            {diyAckGate.modal}

            {tab === "report" && (
              <section className={`mx-auto space-y-5 ${step === "assessment" ? "max-w-7xl" : "max-w-3xl"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h1 className="[font-family:'Barlow_Condensed',sans-serif] text-3xl font-black uppercase tracking-tight">
                      Request Service
                    </h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Tell FixBridge what&apos;s going on - we&apos;ll analyze it and help you DIY or hire a pro.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab("jobs")}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    View my requests
                  </button>
                </div>

                {assistantHandoffIntent ? (
                  <p className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-2 text-sm text-foreground">
                    {assistantHandoffIntent === "site_visit"
                      ? "From Home Assistant — review details below, then continue to schedule a site visit."
                      : assistantHandoffIntent === "remote_quote"
                        ? "From Home Assistant — your issue is prefilled. Review and request a remote quote."
                        : "From Home Assistant — review safe DIY guidance or request professional help."}
                  </p>
                ) : null}

                {step === "intake" && !activeJob && lastAssessmentJobId ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
                    <span>Your last Fixera assessment is saved.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setRestoreReportJobId(lastAssessmentJobId);
                        setStep("assessment");
                      }}
                      className="rounded-lg bg-[#FF4D1C] px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      View result
                    </button>
                  </div>
                ) : null}

                {step === "intake" && (
                  <HomeownerServiceIntake
                    intakePhase={intakePhase}
                    setIntakePhase={setIntakePhase}
                    requestSystemId={requestSystemId}
                    setRequestSystemId={setRequestSystemId}
                    setCategory={(c) => setCategory(c as HomeownerService)}
                    issueArea={issueArea}
                    setIssueArea={setIssueArea}
                    description={description}
                    setDescription={setDescription}
                    adaptiveAnswers={adaptiveAnswers}
                    setAdaptiveAnswers={setAdaptiveAnswers}
                    voiceListening={voiceListening}
                    setVoiceListening={setVoiceListening}
                    voiceRecRef={voiceRecRef}
                    voiceBaseRef={voiceBaseRef}
                    fileRef={fileRef}
                    onFile={onFile}
                    mediaDataUrl={mediaDataUrl}
                    mediaType={mediaType}
                    propertyId={propertyId}
                    setPropertyId={(id) => { setPropertyId(id); setEquipmentKey(""); }}
                    equipmentKey={equipmentKey}
                    setEquipmentKey={setEquipmentKey}
                    properties={properties}
                    onAddAddress={() => {
                      setModalAddressLine1("");
                      setModalCity("");
                      setModalState("");
                      setModalZip("");
                      setModalActionAfterSave(null);
                      setShowAddAddressModal(true);
                    }}
                    partnerCode={partnerCode}
                    setPartnerCode={(c) => setPartnerCode(normalizePartnerCodeInput(c))}
                    partnerLookingUp={partnerLookingUp}
                    partnerInfo={() => partnerInfo}
                    partnerConsent={partnerConsent}
                    setPartnerConsent={setPartnerConsent}
                    busy={busy}
                    error={error}
                    setError={setError}
                    onBack={goBackOneReportStep}
                    onSubmitAi={() => requestAiAssessment()}
                    onHirePro={() => void submitIssue("experts")}
                    preferHire={assessmentMode === "expert"}
                    additionalPhotos={additionalPhotos}
                    onAddPhotos={addAdditionalPhotos}
                    onRemovePhoto={(index) => setAdditionalPhotos((current) => current.filter((_, i) => i !== index))}
                    maxPhotos={MAX_CASE_PHOTOS}
                    onClearMedia={() => {
                      // The next photo becomes the cover.
                      const [next, ...rest] = additionalPhotos;
                      setMediaDataUrl(next || null);
                      setMediaType(next ? "image" : null);
                      setAdditionalPhotos(rest);
                    }}
                    draftSavedAt={intakeDraftSavedAt}
                  />
                )}

                {step === "experts" && (
                  <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
                    <div className="flex items-start gap-3">
                      <Loader2 className="mt-0.5 h-5 w-5 animate-spin text-[#FF4D1C]" />
                      <div>
                        <h2 className="text-lg font-semibold">Preparing your professional service request</h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Your request is being saved. The scheduling form will open next.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {step === "assessment" && (activeJob || pendingAssessment || pendingServiceRequestId != null || assessLoadingStep != null || hireScreenOpen) && (
                  <div id="ai-assessment-panel" className="space-y-5 rounded-lg border border-border bg-card p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={goBackOneReportStep}
                        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                      >
                        <ArrowLeft className="h-4 w-4" /> Back
                      </button>
                      {activeJob && assessmentMode === "expert" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedJobId(activeJob.id);
                            setTab("jobs");
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary"
                        >
                          Track this request
                        </button>
                      ) : null}
                    </div>

                    <div className="flex items-start gap-2">
                      <ShieldAlert className="mt-0.5 h-5 w-5 text-[#FF4D1C]" />
                      <div>
                        <h2 className="text-lg font-semibold">
                          {pendingAssessment?.pendingServiceRequest && String(pendingAssessment.pendingServiceRequest.selectedAction || "").toLowerCase() === "hire"
                            ? "Professional Service Request"
                            : assessmentMode === "expert" || reportPath === "experts" ? "Assessment" : "Fixera Assessment"}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                          {pendingAssessment?.pendingServiceRequest && String(pendingAssessment.pendingServiceRequest.selectedAction || "").toLowerCase() === "hire"
                            ? "Continue the saved request below. You can leave it unpaid and return later while it is still within its 36-hour window."
                            : activeJob?.aiAssessment
                              ? activeJob.aiAssessment.disclaimer ||
                              "Fixera assessment, not a professional diagnosis."
                              : "A first look appears as soon as Fixera starts. Safety and local pricing follow."}
                        </p>
                      </div>
                    </div>

                    {assessmentMsg && activeJob?.aiAssessment ? (
                      <p className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                        {assessmentMsg}
                      </p>
                    ) : null}

                    {pendingAssessment?.pendingServiceRequest && String(pendingAssessment.pendingServiceRequest.selectedAction || "").toLowerCase() === "hire" ? (
                      <div className="space-y-4">
                        <HireProfessionalWizard
                          pendingServiceRequest={pendingAssessment.pendingServiceRequest as PendingProfessionalRequest}
                          busy={busy}
                          setBusy={setBusy}
                          onError={setError}
                          onCancel={() => {
                            setError(null);
                            setPendingAssessment(null);
                            setPendingServiceRequestId(null);
                            setAssessmentMode("diy");
                            setReportPath(null);
                            setStep("intake");
                            setIntakePhase("describe");
                            navigateTab("overview");
                            void refresh();
                          }}
                          onPaid={async (convertedJob) => {
                            if (convertedJob) {
                              setActiveJob(convertedJob);
                              setSelectedJobId(convertedJob.id);
                            }
                            setDispatchSuccessMsg(null);
                            await refresh();
                          }}
                        />
                      </div>
                    ) : pendingAssessment?.pendingServiceRequest?.aiAssessment ? (
                      <div className="space-y-4">
                        <div className="rounded-[1.35rem] border border-border/70 bg-gradient-to-r from-background via-background to-[#FFF7F3] p-4 dark:to-[#241710] sm:p-5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#FF4D1C]">Your next step</p>
                              <h3 className="mt-1 text-lg font-bold">Choose how you want to handle this repair</h3>
                              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                                Nothing has been submitted to a contractor yet. Your request stays saved until you choose a path.
                              </p>
                            </div>
                            <span className="rounded-full border border-[#FF4D1C]/20 bg-[#FF4D1C]/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#FF4D1C]">
                              Pending request
                            </span>
                          </div>

                          <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            <button
                              type="button"
                              onClick={() => setAssessmentMode("diy")}
                              className={`group rounded-2xl border p-4 text-left transition ${assessmentMode === "diy"
                                ? "border-[#FF4D1C] bg-[#FF4D1C]/8 ring-2 ring-[#FF4D1C]/10"
                                : "border-border/70 bg-background/70 hover:border-[#FF4D1C]/35"
                                }`}
                            >
                              <div className="flex items-start gap-3">
                                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${assessmentMode === "diy" ? "bg-[#FF4D1C] text-white" : "bg-muted text-[#FF4D1C]"}`}>
                                  <Wrench className="h-5 w-5" />
                                </span>
                                <span>
                                  <span className="flex items-center gap-2 text-sm font-bold">
                                    DIY with Fixera
                                    {assessmentMode === "diy" ? <CheckCircle className="h-4 w-4 text-[#FF4D1C]" /> : null}
                                  </span>
                                  <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                                    Use the assessment and, when eligible, unlock the guided HomeCare Pro action plan.
                                  </span>
                                </span>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => setAssessmentMode("expert")}
                              className={`group rounded-2xl border p-4 text-left transition ${assessmentMode === "expert"
                                ? "border-[#FF4D1C] bg-[#FF4D1C]/8 ring-2 ring-[#FF4D1C]/10"
                                : "border-border/70 bg-background/70 hover:border-[#FF4D1C]/35"
                                }`}
                            >
                              <div className="flex items-start gap-3">
                                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${assessmentMode === "expert" ? "bg-[#FF4D1C] text-white" : "bg-muted text-[#FF4D1C]"}`}>
                                  <HardHat className="h-5 w-5" />
                                </span>
                                <span>
                                  <span className="flex items-center gap-2 text-sm font-bold">
                                    Hire a Professional
                                    {assessmentMode === "expert" ? <CheckCircle className="h-4 w-4 text-[#FF4D1C]" /> : null}
                                  </span>
                                  <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                                    Choose a service window, review the professional-service payment, then send it to Admin.
                                  </span>
                                </span>
                              </div>
                            </button>
                          </div>
                        </div>

                        <div className="fixera-card p-4">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--fixbridge-orange)]">Here&apos;s what Fixera found</p>
                          <p className="mt-1 text-lg font-semibold">{pendingAssessment.pendingServiceRequest.aiAssessment.summary || "Your repair assessment"}</p>
                          <p className="mt-1 text-sm text-[var(--fixbridge-muted-text)]">
                            Your request is saved while you decide what to do next. This assessment belongs to your pending service request and can be reopened later.
                          </p>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="rounded-md bg-muted/50 p-3 text-sm">
                            <p className="text-muted-foreground">Urgency</p>
                            <p className="font-medium capitalize">{pendingAssessment.pendingServiceRequest.aiAssessment.urgency || " - "}</p>
                          </div>
                          <div className="rounded-md bg-muted/50 p-3 text-sm">
                            <p className="text-muted-foreground">Trade</p>
                            <p className="font-medium">{pendingAssessment.pendingServiceRequest.aiAssessment.recommended_trade || " - "}</p>
                          </div>
                          <div className="rounded-md bg-muted/50 p-3 text-sm">
                            <p className="text-muted-foreground">Confidence</p>
                            <p className="font-medium">
                              {typeof pendingAssessment.pendingServiceRequest.aiAssessment.confidence === "number" && Number.isFinite(pendingAssessment.pendingServiceRequest.aiAssessment.confidence)
                                ? `${Math.round(pendingAssessment.pendingServiceRequest.aiAssessment.confidence * 100)}%`
                                : " - "}
                            </p>
                          </div>
                        </div>

                        <AssessmentHazardBanner assessment={pendingAssessment.pendingServiceRequest.aiAssessment} />
                        <ProBriefCard assessment={pendingAssessment.pendingServiceRequest.aiAssessment} />
                        {pendingAssessment.pendingServiceRequest.aiAssessment.diy_risk_level !== "red" && assessmentStringList(pendingAssessment.pendingServiceRequest.aiAssessment.immediate_safety_steps).length > 0 ? (
                          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                            <p className="font-medium">Safety steps</p>
                            <ul className="mt-1 list-disc pl-5">
                              {assessmentStringList(pendingAssessment.pendingServiceRequest.aiAssessment.immediate_safety_steps).map((s) => (
                                <li key={s}>{s}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        {assessmentMode === "diy" ? (
                          !hasDiyAccess ? (
                            <div className="relative space-y-4">
                              <div className="rounded-[1.5rem] bg-[#F3F4F6] p-4 dark:bg-muted/40 sm:p-6">
                                <div className="mb-4 text-center">
                                  <h3 className="[font-family:'Barlow_Condensed',sans-serif] text-2xl font-black uppercase tracking-tight">Unlock DIY Action Plan</h3>
                                  <p className="mt-1 text-xs text-muted-foreground">Upgrade to HomeCare Pro for full DIY action plans — includes a 7-day free trial.</p>
                                </div>
                                <HomeownerGoProPlans
                                  compact
                                  currentPlanCode={user.planCode}
                                  busy={busy}
                                  isAuthenticated
                                  onAuthenticatedCheckout={handleAuthenticatedCheckout}
                                  onSelectPlan={handleSelectGoProPlan}
                                  onPlansLoaded={(cards) => {
                                    setGoProPlans(cards);
                                    setDiyUnlockCodes(cards.filter((c) => c.unlocksDiy).map((c) => c.planCode));
                                  }}
                                  showFeatureMatrix={false}
                                  checkPricingUpdates={false}
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-xl border border-border bg-card p-4 text-sm">
                              <p className="font-semibold">Your assessment is ready.</p>
                              <p className="mt-1 text-muted-foreground">Your pending request is saved. You can leave this screen and reopen the request later without losing the assessment.</p>
                            </div>
                          )
                        ) : null}
                      </div>
                    ) : null}

                    {!pendingAssessment ? (
                      <>
                        {((assessmentMode === "expert" || reportPath === "experts") && (activeJob || hireScreenOpen)) ? (
                          <div className="space-y-4">
                            <div className="rounded-xl border border-border/70 bg-muted/20 px-4 py-3 text-sm">
                              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Your property</p>
                              <p className="mt-1 font-medium">
                                {(() => {
                                  const prop = properties.find((p) => p.id === (activeJob?.propertyId || propertyId));
                                  return [prop?.addressLine1, prop?.city, prop?.state, prop?.zip].filter(Boolean).join(", ") || "Selected property";
                                })()}
                              </p>
                              {description.trim() ? (
                                <p className="mt-2 text-muted-foreground">{description.trim()}</p>
                              ) : null}
                            </div>
                            {activeJob ? (
                              <HireProfessionalWizard
                                job={activeJob}
                                busy={busy}
                                setBusy={setBusy}
                                onError={setError}
                                onJobUpdated={(updated) => {
                                  setActiveJob(updated);
                                  setSelectedJobId(updated.id);
                                }}
                                onPaid={async () => {
                                  setDispatchSuccessMsg("Service booked. Your professional request is on Home.");
                                  navigateTab("overview");
                                  setSelectedJobId(activeJob.id);
                                  await refresh();
                                }}
                              />
                            ) : (
                              <div className="rounded-xl border border-border/70 px-4 py-3 text-sm">
                                <p className="flex items-center gap-2 font-medium">
                                  <Loader2 className="h-4 w-4 animate-spin text-[#FF4D1C]" />
                                  Preparing your professional service request
                                </p>
                                <div
                                  className="fixera-buffer mt-2"
                                  role="progressbar"
                                  aria-label="Preparing professional service request"
                                />
                                <p className="mt-2 text-muted-foreground">
                                  Please wait while FixBridge finishes setting up your request.
                                </p>
                              </div>
                            )}
                          </div>
                        ) : assessLoadingStep != null ||
                          (isAssessmentProcessing(activeJob) && !hasRenderableAssessment(activeJob) && assessInFlightRef.current === activeJob?.id) ? (
                          <div className="space-y-4">
                            <InstantHazardBanner preScreen={instantHazard} />
                            <FixeraAnalysisExperience
                              mediaUrl={activeJob?.mediaDataUrl || mediaDataUrl}
                              mediaType={activeJob?.mediaType || mediaType}
                              category={activeJob?.category || category}
                              description={description}
                            />
                          </div>
                        ) : !hasRenderableAssessment(activeJob) ? (
                          <div className="space-y-4 rounded-[1.35rem] border border-border/70 bg-gradient-to-r from-background via-background to-[#FFF7F3] p-5 dark:to-[#241710]">
                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#FF4D1C]">Your next step</p>
                              <h3 className="mt-1 text-lg font-bold">Choose how you want to handle this repair</h3>
                              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                                Your request and uploaded media are saved. Fixera is not blocking you from getting professional help while the assessment is unavailable.
                              </p>
                            </div>

                            <div className="grid gap-3 sm:grid-cols-2">
                              <button
                                type="button"
                                disabled={busy || aiAckOpen}
                                onClick={() => {
                                  requestAiAssessment(async () => {
                                    setBusy(true);
                                    setAssessmentMsg(null);
                                    try {
                                      const retryZip =
                                        properties.find((p) => p.id === activeJob?.propertyId)?.zip || null;
                                      const assessed = activeJob
                                        ? await runAssessWithProgress(activeJob.id, retryZip, { force: true })
                                        : null;

                                      if (!assessed?.ok || !assessed.job) {
                                        setAssessmentMsg(
                                          normalizeAssessmentMessage(
                                            assessed?.message || "Fixera is temporarily unavailable. You can still hire a professional."
                                          )
                                        );
                                      } else {
                                        setActiveJob(assessed.job);
                                        setAssessmentMsg(assessed.warning || assessed.pricing?.message || null);
                                        await refresh();
                                      }
                                    } finally {
                                      setBusy(false);
                                    }
                                  });
                                }}
                                className="group rounded-2xl border border-border bg-background p-4 text-left transition hover:border-[#FF4D1C]/40 disabled:opacity-60"
                              >
                                <Sparkles className="h-5 w-5 text-[#FF4D1C]" />
                                <span className="mt-2 block font-semibold">
                                  Try DIY / Fixera Again
                                </span>
                                <span className="mt-1 block text-sm text-muted-foreground">
                                  Retry the assessment and continue with the DIY path when it becomes available.
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setAssessmentMode("expert");
                                  setReportPath("experts");
                                  setHireScreenOpen(true);
                                  if (activeJob) setSelectedJobId(activeJob.id);
                                }}
                                className="group rounded-2xl border border-[#FF4D1C]/30 bg-[#FF4D1C]/5 p-4 text-left transition hover:border-[#FF4D1C]/60"
                              >
                                <HardHat className="h-5 w-5 text-[#FF4D1C]" />
                                <span className="mt-2 block font-semibold">Hire a Professional</span>
                                <span className="mt-1 block text-sm text-muted-foreground">
                                  Continue directly to the professional service request without waiting for Fixera.
                                </span>
                              </button>
                            </div>

                            {assessmentMsg ? (
                              <p className="rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                                {assessmentMsg}
                              </p>
                            ) : null}
                          </div>
                        ) : hasRenderableAssessment(activeJob) ? (
                          <>
                            <div className="fixera-card p-4">
                              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--fixbridge-orange)]">Here&apos;s what Fixera found</p>
                              <p className="mt-1 text-lg font-semibold">
                                {isRedResult
                                  ? (activeJob.aiAssessment?.output_mode === "emergency" ? "This needs urgent professional help" : "This repair needs a professional")
                                  : activeJob.title || activeJob.aiAssessment?.summary || "Your repair assessment"}
                              </p>
                              <p className="mt-1 text-sm text-[var(--fixbridge-muted-text)]">
                                Using Fixera repair intelligence. Similar scenarios are compared for guidance. Learning improvements use validated outcomes, not automatic retraining on this photo.
                              </p>
                            </div>
                            {/* RED: show what Fixera found first, so the homeowner understands the result
                                before any booking option (a RED result is advice, not an automatic booking). */}
                            {isRedResult ? <FixeraFindingsCard assessment={activeJob.aiAssessment} /> : null}
                            {/* RED safety alert + Mode B brief: visible on every tab and plan (never paywalled). */}
                            <AssessmentHazardBanner assessment={activeJob.aiAssessment} />
                            {activeJob.aiAssessment && activeJob.aiAssessment.assessment_stage !== "needs_more_info" ? (
                              <RecallWarrantyCard jobId={activeJob.id} />
                            ) : null}
                            {activeJob.aiAssessment?.output_mode === "pro_brief" || activeJob.aiAssessment?.output_mode === "emergency" ? (
                              <ProBriefCard assessment={activeJob.aiAssessment} />
                            ) : null}
                            {/* Mode Selector Toggle — hidden for RED: only the professional path applies */}
                            {!isRedResult ? (<div className="flex border-b border-border">
                              <button
                                type="button"
                                onClick={() => setAssessmentMode("diy")}
                                className={`flex-1 pb-3 text-center text-sm font-semibold border-b-2 transition ${assessmentMode === "diy"
                                  ? "border-[#FF4D1C] text-[#FF4D1C]"
                                  : "border-transparent text-muted-foreground hover:text-foreground"
                                  }`}
                              >
                                Do It Yourself (DIY)
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setAssessmentMode("expert");
                                  if (activeJob) setSelectedJobId(activeJob.id);
                                }}
                                className={`flex-1 pb-3 text-center text-sm font-semibold border-b-2 transition ${assessmentMode === "expert"
                                  ? "border-[#FF4D1C] text-[#FF4D1C]"
                                  : "border-transparent text-muted-foreground hover:text-foreground"
                                  }`}
                              >
                                Hire a Professional
                              </button>
                            </div>) : null}

                            {assessmentMode !== "expert" && !isRedResult ? (
                              <>
                                <RecommendedFixPanel
                                  assessment={activeJob.aiAssessment as PlanAssessment}
                                  risk={getHomeownerDiyRisk(activeJob)}
                                  safetyPending={safetyConfirmationPending(activeJob)}
                                  onStartGuided={() => void openGuidedDiyStep()}
                                  onReviewSafety={() => setSafetyConcernOpen(true)}
                                  onHire={() => void stopDiyAndGetProfessional()}
                                  onAddPhotos={() => setMorePhotosOpen(true)}
                                />
                                <ConfirmQuestionsCard
                                  questions={fixeraQuestions(activeJob.aiAssessment?.needs_confirmation, [...(activeJob.aiAssessment?.questions_needed || []), ...(activeJob.aiAssessment?.optional_questions || [])])}
                                  optional={activeJob.aiAssessment?.assessment_stage !== "needs_more_info"}
                                  busy={diyChatBusy}
                                  photoCount={assessmentFollowUpPhotos.length}
                                  onAddPhotos={() => followUpPhotoRef.current?.click()}
                                  onSubmit={(text) => void submitAssessmentFollowUp(text)}
                                />
                                {assessmentFollowUpPhotos.length ? (
                                  <div className="rounded-2xl border border-border bg-card p-4">
                                    <div className="grid grid-cols-5 gap-2">
                                      {assessmentFollowUpPhotos.map((url, index) => (
                                        <div key={`${index}-${url.length}`} className="relative">
                                          <img src={url} alt={`Photo ${index + 1} for Fixera`} className="h-16 w-full rounded object-cover" />
                                          <button
                                            type="button"
                                            onClick={() => setAssessmentFollowUpPhotos((current) => current.filter((_, i) => i !== index))}
                                            aria-label={`Remove photo ${index + 1}`}
                                            className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white"
                                          >
                                            <X className="h-3 w-3" />
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">{assessmentFollowUpPhotos.length} of {MAX_CASE_PHOTOS} new photos</span>
                                      <button type="button" disabled={diyChatBusy} onClick={() => void submitAssessmentFollowUp("")} className="inline-flex items-center gap-2 rounded-xl bg-[#FF4D1C] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                                        {diyChatBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                                        Send photos and reassess
                                      </button>
                                    </div>
                                  </div>
                                ) : null}
                              </>
                            ) : null}
                            <input ref={followUpCameraRef} type="file" accept="image/*" capture="environment" aria-label="Take a photo for Fixera" className="sr-only" onChange={(event) => { void prepareAssessmentFollowUpPhotos(Array.from(event.target.files || []).slice(0, 1)); event.currentTarget.value = ""; }} />
                            <input ref={followUpPhotoRef} type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label="Choose photos for Fixera" className="sr-only" onChange={(event) => { void prepareAssessmentFollowUpPhotos(Array.from(event.target.files || [])); event.currentTarget.value = ""; }} />
                            <MorePhotosModal
                              open={morePhotosOpen}
                              requests={assessmentStringList(activeJob.aiAssessment?.evidence_check?.photo_requests)}
                              issues={assessmentStringList(activeJob.aiAssessment?.evidence_check?.photo_issue_text)}
                              questions={activeJob.aiAssessment?.assessment_stage === "needs_more_info"
                                ? fixeraQuestions(activeJob.aiAssessment?.needs_confirmation, activeJob.aiAssessment?.questions_needed)
                                : []}
                              photos={assessmentFollowUpPhotos}
                              busy={diyChatBusy}
                              // The pop-up stays open while photos are chosen so the list stays visible.
                              onUpload={() => followUpPhotoRef.current?.click()}
                              onTakePhoto={() => followUpCameraRef.current?.click()}
                              onRemovePhoto={(index) => setAssessmentFollowUpPhotos((current) => current.filter((_, i) => i !== index))}
                              // Closing/re-opening after the reassessment is handled by the effect above.
                              onSubmit={(text) => void submitAssessmentFollowUp(text)}
                              onClose={() => setMorePhotosOpen(false)}
                              onHire={() => { setMorePhotosOpen(false); void stopDiyAndGetProfessional(); }}
                            />

                            {assessmentMode === "expert" || isRedResult ? (
                              <div className="space-y-4">
                                {isRedResult ? (
                                  <div>
                                    <h3 className="text-base font-semibold">Your options</h3>
                                    <p className="mt-1 text-sm text-muted-foreground">
                                      Read what Fixera found above. When you are ready, you can book a licensed professional here — nothing is booked until you choose to.
                                    </p>
                                  </div>
                                ) : null}
                                {/* Emergency (gas, fire, CO...): booking a repair is NOT emergency help. The booking
                                    card stays hidden until the homeowner confirms the scene was made safe. */}
                                {isEmergencyResult && emergencyClearedJobId !== activeJob?.id ? (
                                  <div role="note" className="rounded-xl border-2 border-red-600/50 bg-red-600/5 p-4 text-sm">
                                    <p className="font-semibold">First get safe — booking a repair is not emergency help.</p>
                                    <p className="mt-1">
                                      Leave the home now and call 911 or your gas / electric utility from outside. A FixBridge booking does not send emergency responders.
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => setEmergencyClearedJobId(activeJob?.id ?? null)}
                                      className="mt-3 rounded-xl border border-border bg-background px-4 py-2 text-sm font-semibold"
                                    >
                                      The emergency is over and it has been made safe — book a repair
                                    </button>
                                  </div>
                                ) : null}
                                {activeJob && !(isEmergencyResult && emergencyClearedJobId !== activeJob.id) ? (
                                  <ServiceTrackingCard
                                    job={jobs.find((j) => j.id === activeJob.id) || activeJob}
                                    compact
                                    onMessage={() => {
                                      setSelectedJobId(activeJob.id);
                                      setTab("jobs");
                                      setShowTechMessage(true);
                                    }}
                                    onChangeSchedule={() => {
                                      setSelectedJobId(activeJob.id);
                                      setTab("jobs");
                                      setForceEditSchedule(true);
                                    }}
                                  />
                                ) : null}
                                {dispatchSuccessMsg ? (
                                  <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-100">
                                    {dispatchSuccessMsg}
                                  </p>
                                ) : null}
                                {!isRedResult ? (
                                  <>
                                <p className="text-sm leading-relaxed">{activeJob.aiAssessment?.summary || "Assessment saved."}</p>
                                <div className="grid gap-3 sm:grid-cols-3">
                                  <div className="rounded-md bg-muted/50 p-3 text-sm">
                                    <p className="text-muted-foreground">Urgency</p>
                                    <p className="font-medium capitalize">{activeJob.aiAssessment?.urgency || " - "}</p>
                                  </div>
                                  <div className="rounded-md bg-muted/50 p-3 text-sm">
                                    <p className="text-muted-foreground">Trade</p>
                                    <p className="font-medium">{activeJob.aiAssessment?.recommended_trade || " - "}</p>
                                  </div>
                                  <div className="rounded-md bg-muted/50 p-3 text-sm">
                                    <p className="text-muted-foreground">Confidence</p>
                                    <p className="font-medium">
                                      {typeof activeJob.aiAssessment?.confidence === "number" &&
                                        Number.isFinite(activeJob.aiAssessment.confidence)
                                        ? `${Math.round(activeJob.aiAssessment.confidence * 100)}%`
                                        : " - "}
                                    </p>
                                  </div>
                                </div>
                                {assessmentStringList(activeJob.aiAssessment?.immediate_safety_steps).length > 0 && (
                                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                                    <p className="font-medium">Safety steps</p>
                                    <ul className="mt-1 list-disc pl-5">
                                      {assessmentStringList(activeJob.aiAssessment?.immediate_safety_steps).map((s) => (
                                        <li key={s}>{s}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                <HomeownerLocalEstimate job={activeJob} />
                                  </>
                                ) : null}
                                <div className="rounded-xl border border-border bg-card p-4 text-sm">
                                  <p className="font-semibold">Your existing assessment will be sent with the service request.</p>
                                  <p className="mt-1 text-muted-foreground">You do not need to re-enter the property, issue, or photos.</p>
                                  <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                                    <div>
                                      <dt className="text-xs text-muted-foreground">Issue</dt>
                                      <dd>{activeJob.title || activeJob.description || "Reported issue"}</dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-muted-foreground">Property</dt>
                                      <dd>{activeJob.fullAddress || activeJob.cityStateZip || "Saved property"}</dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-muted-foreground">Assessment</dt>
                                      <dd>{activeJob.aiAssessment?.summary || "Assessment on file"}</dd>
                                    </div>
                                    <div>
                                      <dt className="text-xs text-muted-foreground">Risk</dt>
                                      <dd className="capitalize">{String(activeJob.diyRiskLevel || activeJob.aiAssessment?.diy_risk_level || "green")}</dd>
                                    </div>
                                  </dl>
                                  {diyShowProfessionalHandoff ? (
                                    <p className="mt-3 text-muted-foreground">{DIY_PROFESSIONAL_HANDOFF_MESSAGE}</p>
                                  ) : null}
                                </div>
                                <HireProfessionalWizard
                                  job={activeJob}
                                  busy={busy}
                                  setBusy={setBusy}
                                  onError={setError}
                                  onJobUpdated={(updated) => {
                                    setActiveJob(updated);
                                    setSelectedJobId(updated.id);
                                  }}
                                  onPaid={async () => {
                                    setDispatchSuccessMsg("Service booked. Your professional request is on Home.");
                                    navigateTab("overview");
                                    setSelectedJobId(activeJob.id);
                                    await refresh();
                                  }}
                                />
                              </div>
                            ) : (
                              !hasDiyAccess ? (
                                <div className="relative space-y-4">
                                  <div className="pointer-events-none select-none opacity-20 blur-sm">
                                    <div className="grid gap-4 sm:grid-cols-2">
                                      <div className="rounded-xl border border-border bg-muted/20 p-4">
                                        <h4 className="font-semibold text-sm mb-3">Required Tools</h4>
                                        <div className="h-4 w-3/4 bg-muted rounded mb-2" />
                                        <div className="h-4 w-1/2 bg-muted rounded" />
                                      </div>
                                      <div className="rounded-xl border border-border bg-muted/20 p-4">
                                        <h4 className="font-semibold text-sm mb-3">Materials Needed</h4>
                                        <div className="h-4 w-3/4 bg-muted rounded mb-2" />
                                        <div className="h-4 w-1/2 bg-muted rounded" />
                                      </div>
                                    </div>
                                  </div>

                                  <div className="relative z-10 rounded-[1.5rem] bg-[#F3F4F6] p-4 dark:bg-muted/40 sm:p-6">
                                    <div className="mb-4 text-center">
                                      <h3 className="[font-family:'Barlow_Condensed',sans-serif] text-2xl font-black uppercase tracking-tight">
                                        Unlock DIY Action Plan
                                      </h3>
                                      <p className="mt-1 text-xs text-muted-foreground">
                                        Upgrade to HomeCare Pro for full DIY action plans — includes a 7-day free trial.
                                      </p>
                                    </div>
                                    <HomeownerGoProPlans
                                      compact
                                      currentPlanCode={user.planCode}
                                      busy={busy}
                                      isAuthenticated
                                      onAuthenticatedCheckout={handleAuthenticatedCheckout}
                                      onSelectPlan={handleSelectGoProPlan}
                                      onPlansLoaded={(cards) => {
                                        setGoProPlans(cards);
                                        setDiyUnlockCodes(
                                          cards.filter((c) => c.unlocksDiy).map((c) => c.planCode)
                                        );
                                      }}
                                      showFeatureMatrix={false}
                                      checkPricingUpdates={false}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <div className="space-y-4">
                                  {diySafetyAccepted ? (
                                    <p className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                                      {DIY_SESSION_REMINDER}
                                    </p>
                                  ) : null}
                                  {(() => {
                                    const risk = getHomeownerDiyRisk(activeJob);
                                    const riskText = risk;
                                    const reasonCodes = (activeJob.diyRiskReasonCodes ||
                                      activeJob.aiAssessment?.diy_risk_reason_codes ||
                                      []) as string[];
                                    const emergencyCodes = new Set(["GAS", "FIRE", "CO", "LIVE_ELECTRICAL", "FLOOD_ELECTRICAL", "STRUCTURAL", "EMERGENCY"]);
                                    const safety = activeJob.aiAssessment?.diy_safety;
                                    const showEmergency = risk === "red" && (safety
                                      ? safety.decision === "emergency"
                                      : reasonCodes.some((c) => emergencyCodes.has(String(c))));
                                    const professionalOnly = risk === "red" && !showEmergency;
                                    return (
                                      <>
                                        {/* Emergency alert now renders above the tabs (AssessmentHazardBanner). */}
                                        {diyUserStopActive ? (
                                          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-950 dark:text-amber-100">
                                            <p className="font-semibold">DIY paused</p>
                                            <p className="mt-1 text-xs leading-relaxed">
                                              You indicated you want to stop or need help. Request a professional when you are ready — your issue details will carry over.
                                            </p>
                                          </div>
                                        ) : null}
                                        <p className="sr-only" aria-live="polite">
                                          Safety status: {riskStatusLabel(riskText)}
                                        </p>
                                        {risk === "yellow" ? (
                                          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-amber-950 dark:text-amber-100 flex gap-3">
                                            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                                            <div className="text-sm">
                                              <p className="font-semibold">{safety?.requires_confirmation ? "Safety Concern: Limited DIY" : "Use Caution"}</p>
                                              <p className="mt-1 opacity-90 text-xs leading-relaxed">
                                                {safety?.summary ||
                                                  "We can help with limited, low-risk checks, but this issue may require professional service. Avoid opening, disassembling, climbing, handling hazardous materials, or performing work outside your experience."}
                                              </p>
                                              {safety?.reasons?.length ? (
                                                <ul className="mt-2 list-disc pl-5 text-xs space-y-1">
                                                  {safety.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                                                </ul>
                                              ) : null}
                                              {safetyConfirmationPending(activeJob) ? (
                                                <button
                                                  type="button"
                                                  onClick={() => setSafetyConcernOpen(true)}
                                                  className="mt-3 mr-2 inline-flex items-center rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
                                                >
                                                  Review safety notice{activeJob.aiAssessment?.withheld_step_count ? ` to see ${activeJob.aiAssessment.withheld_step_count} DIY steps` : ""}
                                                </button>
                                              ) : null}
                                              <button
                                                type="button"
                                                onClick={() => void stopDiyAndGetProfessional()}
                                                className="mt-3 inline-flex items-center rounded-lg border border-primary px-3 py-1.5 text-xs font-semibold text-primary"
                                              >
                                                Get a Professional
                                              </button>
                                            </div>
                                          </div>
                                        ) : null}
                                      </>
                                    );
                                  })()}
                                  <DiyStopProfessionalBar
                                    onStop={() => void stopDiyAndGetProfessional()}
                                    onGetProfessional={() => void stopDiyAndGetProfessional()}
                                  />
                                  {/* DIY Caution Banner if not safe */}
                                  {!activeJob.aiAssessment?.safe_diy_allowed && getHomeownerDiyRisk(activeJob) !== "red" && activeJob.aiAssessment?.assessment_stage !== "needs_more_info" && (
                                    <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-4 text-red-950 dark:text-red-100 flex gap-3">
                                      <ShieldAlert className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
                                      <div className="text-sm">
                                        <p className="font-semibold">Professional Service Recommended</p>
                                        <p className="mt-1 opacity-90 text-xs leading-relaxed">
                                          Fixera found something that may require a professional. A licensed professional is the safer next step.
                                        </p>
                                      </div>
                                    </div>
                                  )}

                                  <div className="grid gap-3 md:grid-cols-2">
                                    <div className="rounded-xl border border-border bg-card p-3 text-sm">
                                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What Fixera sees</p>
                                      <ul className="mt-2 list-disc space-y-1 pl-4">
                                        {(assessmentStringList(activeJob.aiAssessment?.observed_evidence).length
                                          ? assessmentStringList(activeJob.aiAssessment?.observed_evidence)
                                          : assessmentStringList(activeJob.aiAssessment?.visual_findings)
                                        ).slice(0, 4).map((item) => <li key={item}>{item}</li>)}
                                      </ul>
                                    </div>
                                    <div className="rounded-xl border border-border bg-card p-3 text-sm">
                                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What may be happening</p>
                                      <ul className="mt-2 list-disc space-y-1 pl-4">
                                        {assessmentStringList(activeJob.aiAssessment?.likely_causes).slice(0, 4).map((item) => <li key={item}>{item}</li>)}
                                      </ul>
                                    </div>
                                  </div>

                                  <DiySafetyRationaleCard safety={activeJob.aiAssessment?.diy_safety} doNotAttempt={assessmentStringList(activeJob.aiAssessment?.do_not_attempt)} />
                                  {getHomeownerDiyRisk(activeJob) !== "red" && activeJob.aiAssessment?.assessment_stage !== "needs_more_info" ? (
                                    <div className="grid gap-3 md:grid-cols-2">
                                      <DiyPartsCostCard estimate={activeJob.aiAssessment?.diy_parts_cost_estimate} />
                                      <FollowUpMaintenanceCard items={activeJob.aiAssessment?.follow_up_maintenance} />
                                    </div>
                                  ) : null}

                                  <HomeownerDiyExperience
                                    userName={user.name}
                                    jobId={activeJob.id}
                                    title={activeJob.title || activeJob.category || "Repair"}
                                    category={activeJob.category || ""}
                                    selectedCategory={requestSystemId ? tradeLabel(requestSystemId) : ""}
                                    assessmentCategory={activeJob.aiAssessment?.recommended_trade || activeJob.aiAssessment?.category || ""}
                                    subcategory={activeJob.serviceSubcategory || activeJob.aiAssessment?.service_subcategory || ""}
                                    description={activeJob.description || ""}
                                    findings={assessmentStringList(activeJob.aiAssessment?.observed_evidence).length
                                      ? assessmentStringList(activeJob.aiAssessment?.observed_evidence)
                                      : assessmentStringList(activeJob.aiAssessment?.visual_findings)}
                                    summary={activeJob.aiAssessment?.summary || ""}
                                    photoUrl={activeJob.mediaType?.startsWith("image") ? activeJob.mediaDataUrl : null}
                                    risk={getHomeownerDiyRisk(activeJob)}
                                    steps={assessmentStringList(activeJob.aiAssessment?.diy_steps)}
                                    guideSteps={activeJob.aiAssessment?.diy_guide_steps || []}
                                    tools={assessmentResources(activeJob.aiAssessment?.tools_required)}
                                    materials={assessmentResources(activeJob.aiAssessment?.materials_needed)}
                                    causes={assessmentStringList(activeJob.aiAssessment?.likely_causes)}
                                    stopConditions={assessmentStringList(activeJob.aiAssessment?.stop_conditions)}
                                    completionChecks={assessmentStringList(activeJob.aiAssessment?.completion_checks)}
                                    stepIndex={diyStepIndex}
                                    completed={diyCompletedSteps}
                                    bookmarked={diyBookmarked}
                                    savingStep={diySavingStep}
                                    stepSaved={diyStepSaved}
                                    chatMessages={diyChatMessages}
                                    chatInput={diyChatInput}
                                    chatBusy={diyChatBusy}
                                    chatBlocked={getHomeownerDiyRisk(activeJob) === "red" || diyUserStopActive}
                                    speakingText={speakingText}
                                    view={diyView}
                                    onView={setDiyView}
                                    onBack={() => setDiyView("home")}
                                    onConfirmFixed={(details) => void confirmDiyRepairOutcome("fixed", details)}
                                    onStillBroken={(details) => void confirmDiyRepairOutcome("still_broken", details)}
                                    onOpenStep={() => void openGuidedDiyStep()}
                                    onOpenIdeas={() => setDiyView("ideas")}
                                    onCompleteStep={() => void completeCurrentDiyStep()}
                                    onStepFeedback={async (kind) => {
                                      if (kind === "worked") {
                                        void completeCurrentDiyStep();
                                        return;
                                      }
                                      const stepTitle = activeJob.aiAssessment?.diy_guide_steps?.[diyStepIndex]?.title || `step ${diyStepIndex + 1}`;
                                      if (kind === "cannot") {
                                        // Stop this action (no tool, cannot reach it, not safe for them) and offer the professional route.
                                        const saved = await recordFixeraDiyEvent(activeJob.id, {
                                          event: "step_cannot_do",
                                          stepIndex: diyStepIndex,
                                          completedStepIndexes: Object.entries(diyCompletedSteps).filter(([, done]) => done).map(([index]) => Number(index)),
                                          note: `Homeowner cannot do "${stepTitle}".`,
                                        });
                                        if (!saved.ok) setError(saved.message || "Could not save this repair observation.");
                                        openProfessionalFromDiy();
                                        return;
                                      }
                                      const feedbackSaved = await recordFixeraDiyEvent(activeJob.id, {
                                        event: kind === "failed" ? "step_failed" : "step_different",
                                        stepIndex: diyStepIndex,
                                        completedStepIndexes: Object.entries(diyCompletedSteps).filter(([, done]) => done).map(([index]) => Number(index)),
                                        note: kind === "failed" ? "Homeowner reported that the step did not work." : "Homeowner reported a different observation.",
                                      });
                                      if (!feedbackSaved.ok) {
                                        setError(feedbackSaved.message || "Could not save this repair observation.");
                                      }
                                      if (kind === "failed") {
                                        const prompt = `Step "${stepTitle}" did not work. Give one focused next check for this step only. Do not rewrite the repair plan.`;
                                        setDiyView("chat");
                                        void sendDiyChatMessage(prompt);
                                        return;
                                      }
                                      void reassessWithFixera(`I see something different on ${stepTitle}.`);
                                    }}
                                    onNewHazard={async (description) => {
                                      // Re-triage at once: an active hazard locks DIY on the server and shows the safety screen.
                                      setDiyUserStopActive(true);
                                      setDiyIsGuided(false);
                                      const res = await recordFixeraDiyEvent(activeJob.id, { event: "new_hazard", stepIndex: diyStepIndex, observation: description });
                                      if (!res.ok) {
                                        setError(res.message || "Could not report the danger. Stop the repair and call a professional; if anyone is in danger, call 911.");
                                        return;
                                      }
                                      if (res.assessment) {
                                        setActiveJob((prev) => prev ? {
                                          ...prev,
                                          diyRiskLevel: (res.hazard?.active ? "red" : prev.diyRiskLevel),
                                          aiAssessment: { ...prev.aiAssessment, ...(res.assessment as typeof prev.aiAssessment) },
                                        } : prev);
                                      }
                                      if (res.reassess) {
                                        // Not an active hazard by the rules: let Fixera re-assess the whole case with it.
                                        void reassessWithFixera(`NEW HAZARD reported during the repair: ${description}`);
                                      } else {
                                        setDiyView("home");
                                        setTab("report");
                                      }
                                    }}
                                    onToggleBookmark={() => setDiyBookmarked((v) => !v)}
                                    onHire={openProfessionalFromDiy}
                                    onNotComfortable={openProfessionalFromDiy}
                                    onChatInput={setDiyChatInput}
                                    onSendChat={(text) => void sendDiyChatMessage(text)}
                                    onSpeak={speakText}
                                    onUnsafeChat={() => {
                                      setDiyUserStopActive(true);
                                      setDiyIsGuided(false);
                                    }}
                                  />

                                  <DiyIncidentReportForm jobId={activeJob.id} />
                                </div>
                              )
                            )}
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                )}
              </section>
            )}

            {tab === "jobs" && (
              <section className="mx-auto max-w-5xl space-y-4">
                {staleNotice ? (
                  <StaleItemNotice
                    message={staleNotice}
                    onBack={() => {
                      setStaleNotice(null);
                      setSelectedJobId(null);
                    }}
                  />
                ) : null}
                {invoicePaymentMsg ? (
                  <p
                    className={`rounded-xl border px-4 py-3 text-sm ${invoicePaymentMsg.includes("OK")
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-100"
                      }`}
                  >
                    {invoicePaymentMsg}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="[font-family:'Barlow_Condensed',sans-serif] text-3xl font-black uppercase tracking-tight">
                      Jobs
                    </h1>
                    <p className="mt-1 text-sm text-muted-foreground hidden sm:block">
                      Active work, quotes, appointments, and history - same as desktop, organized for mobile.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openRequestService()}
                    className="hidden sm:inline-flex items-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-sm font-semibold text-white"
                  >
                    <PlusCircle size={16} /> New request
                  </button>
                </div>

                <div className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-muted/40 p-1">
                  {JOBS_SEGMENTS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setJobsSegment(s.id);
                        setSelectedJobId(null);
                      }}
                      className={`shrink-0 rounded-lg px-3 py-2 text-sm font-semibold transition ${jobsSegment === s.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                        }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                {loading ? (
                  <p className="text-sm text-muted-foreground">Loading...</p>
                ) : jobs.length === 0 ? (
                  <div className="rounded-[1.5rem] border border-dashed border-border bg-card px-6 py-12 text-center">
                    <p className="text-sm text-muted-foreground">
                      {error || "No requests yet. Report an issue to start tracking."}
                    </p>
                    <button
                      type="button"
                      onClick={() => openRequestService()}
                      className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-sm font-semibold text-white"
                    >
                      Request Service
                    </button>
                  </div>
                ) : filteredJobs.length === 0 ? (
                  <div className="rounded-[1.5rem] border border-dashed border-border bg-card px-6 py-10 text-center">
                    <p className="text-sm text-muted-foreground">Nothing in {jobsSegment} right now.</p>
                  </div>
                ) : (
                  <div className="grid gap-4 lg:grid-cols-[0.9fr_1.2fr]">
                    <div className={`space-y-2 ${isMobile && selectedJobId ? "hidden" : ""}`}>
                      {filteredJobs.map((job) => (
                        <button
                          key={job.id}
                          type="button"
                          onClick={() => {
                            navigateTo({
                              role: "homeowner",
                              tab: "jobs",
                              jobsSegment,
                              jobId: job.id,
                            });
                            setShowTechMessage(false);
                            setTechMessageSent(false);
                          }}
                          className={`w-full rounded-2xl border p-3.5 text-left transition ${(selectedJobId ?? filteredJobs[0]?.id) === job.id
                            ? "border-primary bg-primary/5 shadow-sm"
                            : "border-border bg-card hover:border-primary/30"
                            }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold">{job.title || job.category}</p>
                            <span className="text-[11px] text-muted-foreground">{job.bookingId || `FB-${job.id}`}</span>
                          </div>
                          <p className="mt-1 text-sm text-muted-foreground">{STATUS_LABELS[job.status] || job.status}</p>
                          <p className="mt-1 text-sm tabular-nums">{moneyRange(job)}</p>
                        </button>
                      ))}
                    </div>
                    {(selectedJob ?? filteredJobs[0] ?? null) && (
                      <div className={`space-y-3 ${isMobile && !selectedJobId ? "hidden" : ""}`}>
                        {isMobile && selectedJobId && (
                          <AppBackButton onBack={goBack} label="Back to Jobs" className="-ml-1" />
                        )}
                        <div id={`job-tracking-section-${(selectedJob ?? filteredJobs[0] ?? null)?.id || ""}`}>
                          <ServiceTrackingCard
                            job={selectedJob ?? filteredJobs[0]}
                            onMessage={() => {
                              setShowTechMessage(true);
                              setTechMessageSent(false);
                            }}
                            onChangeSchedule={() => {
                              setForceEditSchedule(true);
                              // Keep details visible; scroll-friendly cue via force flag
                            }}
                          />
                        </div>
                        {showTechMessage && (
                          <div className="rounded-[1.5rem] border border-border bg-card p-4 space-y-3">
                            <p className="text-sm font-semibold">Message technician</p>
                            {techMessageSent ? (
                              <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
                                Message sent. Your technician will reply here when available.
                              </p>
                            ) : (
                              <>
                                <textarea
                                  rows={3}
                                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
                                  placeholder="Hi - any update on arrival time?"
                                  value={techMessageDraft}
                                  onChange={(e) => setTechMessageDraft(e.target.value)}
                                />
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={!techMessageDraft.trim()}
                                    onClick={() => {
                                      setTechMessageSent(true);
                                      setTechMessageDraft("");
                                    }}
                                    className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                                  >
                                    Send
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setShowTechMessage(false)}
                                    className="rounded-xl border border-border px-4 py-2 text-sm font-semibold"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                        <HomeownerJobDetailPanel
                          key={
                            (selectedJob || filteredJobs[0])
                              ? `homeowner-job-${(selectedJob || filteredJobs[0]).id}-${(selectedJob || filteredJobs[0]).updatedAt || ""}-${proposal?.id || "none"}-${proposal?.status || ""}`
                              : "homeowner-job-none"
                          }
                          job={selectedJob || filteredJobs[0]}
                          proposal={proposal}
                          properties={properties}
                          busy={busy}
                          estimateLabel={moneyRange(selectedJob || filteredJobs[0])}
                          onBusy={setBusy}
                          onError={setError}
                          onRefresh={refresh}
                          focus={jobFocus}
                          forceEditSchedule={forceEditSchedule}
                          onEditScheduleConsumed={() => setForceEditSchedule(false)}
                          onNeedAddress={({
                            propertyId,
                            jobId,
                            line1,
                            line2,
                            city,
                            state,
                            zip,
                          }) => {
                            setShowAddressPromptPropertyId(propertyId);
                            setAddressPromptLine1(line1);
                            setAddressPromptLine2(line2);
                            setAddressPromptCity(city);
                            setAddressPromptState(state);
                            setAddressPromptZip(zip);
                            setAddressPromptJobId(jobId);
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}



            {tab === "properties" && (
              <HomeownerPropertyPage
                properties={properties}
                propertiesLoading={propertiesLoading}
                busy={false}
                onBusy={setBusy}
                onError={setError}
                onRefresh={refresh}
                onCreateProperty={createAndAdoptProperty}
                onPropertyUpdated={applyPropertyUpdate}
                onReloadProperty={(id) => void reloadProperty(id)}
              />
            )}

            {tab === "legal" && (
              <HomeownerLegalPanel />
            )}

            {tab === "profile" && (
              <section className="space-y-4 rounded-xl border border-border bg-card p-5 text-sm shadow-sm max-w-xl">
                <div className="flex items-center justify-between border-b border-border/60 pb-3">
                  <div>
                    <h1 className="text-xl font-bold tracking-wide">Account Profile</h1>
                    <p className="text-xs text-muted-foreground mt-0.5">Manage your personal and contact details.</p>
                  </div>
                  {!isEditingProfile && (
                    <button
                      type="button"
                      onClick={() => setIsEditingProfile(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white hover:bg-muted/40 px-3 py-1.5 text-xs font-semibold transition dark:bg-background/40"
                    >
                      Edit Profile
                    </button>
                  )}
                </div>

                <div className="rounded-lg border border-border bg-muted/20 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Subscription</p>
                  {!entitlementReady ? (
                    <p className="mt-2 text-xs text-muted-foreground">Checking your plan...</p>
                  ) : hasHomeCarePro ? (
                    <>
                      <p className="mt-1 text-xs text-muted-foreground">Current plan</p>
                      <p className="text-base font-semibold">HomeCare Pro</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Status:{" "}
                        <span className="font-medium text-foreground">
                          {homeCareSub?.cancelAtPeriodEnd ? "Cancellation scheduled" : "Active"}
                        </span>
                      </p>
                      {homeCareSub?.cancelAtPeriodEnd && homeCareSub.currentPeriodEnd ? (
                        <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                          Your HomeCare Pro plan remains active until{" "}
                          {new Date(homeCareSub.currentPeriodEnd).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                          .
                        </p>
                      ) : homeCareSub?.currentPeriodEnd ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Billing renews{" "}
                          <span className="font-medium text-foreground">
                            {new Date(homeCareSub.currentPeriodEnd).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </span>
                        </p>
                      ) : null}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={subActionBusy}
                          onClick={() => void handleManageBilling()}
                          className="inline-flex rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold disabled:opacity-60"
                        >
                          Manage subscription
                        </button>
                        {homeCareSub?.cancelAtPeriodEnd ? (
                          <button
                            type="button"
                            disabled={subActionBusy}
                            onClick={() => {
                              setSubActionBusy(true);
                              void resumeHomeCareSubscription()
                                .then(async (r) => {
                                  if (!r.ok) {
                                    setError(r.message || "Could not keep your subscription.");
                                    return;
                                  }
                                  await refreshHomeCareEntitlement();
                                })
                                .finally(() => setSubActionBusy(false));
                            }}
                            className="inline-flex rounded-lg bg-[#FF6B2C] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                          >
                            Keep subscription
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={subActionBusy}
                            onClick={() => setCancelPlanOpen(true)}
                            className="inline-flex text-xs font-medium text-muted-foreground underline-offset-2 hover:underline disabled:opacity-60"
                          >
                            Cancel subscription
                          </button>
                        )}
                      </div>
                    </>
                  ) : homeCareSub?.paymentIssue ? (
                    <>
                      <p className="mt-1 text-base font-semibold">HomeCare Pro</p>
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">There's a problem with your HomeCare Pro billing.</p>
                      <button
                        type="button"
                        disabled={subActionBusy}
                        onClick={() => void handleManageBilling()}
                        className="mt-3 inline-flex rounded-lg border border-[#FF6B2C]/40 bg-[#FF6B2C]/10 px-3 py-2 text-xs font-semibold text-[#FF6B2C] disabled:opacity-60"
                      >
                        Update payment method
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="mt-1 text-xs text-muted-foreground">Current plan</p>
                      <p className="text-base font-semibold">{displayPlanLabel(user.planCode)}</p>
                      <button
                        type="button"
                        onClick={() => navigateTab("go-pro")}
                        className="mt-3 inline-flex rounded-lg bg-[#FF6B2C] px-3 py-2 text-xs font-semibold text-white"
                      >
                        Upgrade to HomeCare Pro
                      </button>
                    </>
                  )}
                </div>
                {cancelPlanOpen ? (
                  <div className="rounded-lg border border-amber-300/70 bg-amber-50 p-4 text-sm dark:border-amber-800 dark:bg-amber-950/30">
                    <p className="font-semibold">Cancel HomeCare Pro?</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Your plan will remain available until the end of the current billing period. After that, HomeCare Pro features will no longer be available.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={subActionBusy}
                        onClick={() => setCancelPlanOpen(false)}
                        className="inline-flex rounded-lg bg-[#FF6B2C] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        Keep HomeCare Pro
                      </button>
                      <button
                        type="button"
                        disabled={subActionBusy}
                        onClick={() => {
                          setSubActionBusy(true);
                          void cancelHomeCareSubscription()
                            .then(async (r) => {
                              if (!r.ok) {
                                setError(r.message || "Could not cancel subscription.");
                                return;
                              }
                              setCancelPlanOpen(false);
                              await refreshHomeCareEntitlement();
                            })
                            .finally(() => setSubActionBusy(false));
                        }}
                        className="inline-flex rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold disabled:opacity-60"
                      >
                        Cancel subscription
                      </button>
                    </div>
                  </div>
                ) : null}

                {isEditingProfile ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!editName.trim() || !editEmail.trim()) {
                        setError("Name and Email cannot be empty.");
                        return;
                      }
                      setBusy(true);
                      setError(null);
                      try {
                        const { updateUserProfile } = await import("./auth");
                        const r = await updateUserProfile({
                          name: editName.trim(),
                          email: editEmail.trim(),
                          phone: editPhone.trim() || undefined,
                          gender: editGender.trim() || undefined,
                          dob: editDob.trim() || undefined,
                          photoDataUrl: editPhotoDataUrl,
                        });
                        if (r.ok) {
                          if (onUserUpdated) onUserUpdated(r.user);
                          setIsEditingProfile(false);
                        } else {
                          setError(r.message || "Failed to update profile.");
                        }
                      } catch (err: any) {
                        setError(err.message || "Network error. Please try again.");
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="space-y-4"
                  >
                    {/* Profile Pic Upload */}
                    <div className="flex items-center gap-4 border-b border-border/60 pb-4">
                      {editPhotoDataUrl ? (
                        <img
                          src={editPhotoDataUrl}
                          alt="Profile Avatar"
                          className="h-16 w-16 rounded-full object-cover border border-[#FF4D1C]/20 shadow-sm"
                        />
                      ) : (
                        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary/80 text-secondary-foreground font-semibold text-lg border border-border">
                          {String(editName || user.name || "U").slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="grid gap-1">
                        <span className="text-xs font-semibold">Profile Picture</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="text-xs file:mr-2 file:py-1 file:px-2 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-[#FF4D1C]/10 file:text-[#FF4D1C] hover:file:bg-[#FF4D1C]/20 cursor-pointer"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              if (file.size > 2_000_000) {
                                alert("Image must be smaller than 2MB.");
                                return;
                              }
                              const reader = new FileReader();
                              reader.onload = () => {
                                setEditPhotoDataUrl(reader.result as string);
                              };
                              reader.readAsDataURL(file);
                            }
                          }}
                        />
                        {editPhotoDataUrl && (
                          <button
                            type="button"
                            onClick={() => setEditPhotoDataUrl(null)}
                            className="text-[10px] text-red-500 font-medium hover:underline text-left"
                          >
                            Remove photo
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid gap-1">
                        <span className="text-xs font-medium text-muted-foreground">Full Name</span>
                        <input
                          required
                          type="text"
                          className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[#FF4D1C] focus:ring-1 focus:ring-[#FF4D1C]/20"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-xs font-medium text-muted-foreground">Email Address</span>
                        <input
                          required
                          type="email"
                          className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[#FF4D1C] focus:ring-1 focus:ring-[#FF4D1C]/20"
                          value={editEmail}
                          onChange={(e) => setEditEmail(e.target.value)}
                        />
                      </label>
                      <label className="grid gap-1 sm:col-span-2">
                        <span className="text-xs font-medium text-muted-foreground">Phone Number</span>
                        <input
                          type="tel"
                          className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[#FF4D1C] focus:ring-1 focus:ring-[#FF4D1C]/20"
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                          placeholder="e.g. +1 (555) 000-0000"
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-xs font-medium text-muted-foreground">Gender</span>
                        <select
                          className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[#FF4D1C] focus:ring-1 focus:ring-[#FF4D1C]/20 text-foreground"
                          value={editGender}
                          onChange={(e) => setEditGender(e.target.value)}
                        >
                          <option value="">Select Gender (Optional)</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                          <option value="Non-binary">Non-binary</option>
                          <option value="Prefer not to say">Prefer not to say</option>
                        </select>
                      </label>
                      <label className="grid gap-1">
                        <span className="text-xs font-medium text-muted-foreground">Date of Birth (DOB)</span>
                        <input
                          type="date"
                          className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[#FF4D1C] focus:ring-1 focus:ring-[#FF4D1C]/20 text-foreground"
                          value={editDob}
                          onChange={(e) => setEditDob(e.target.value)}
                        />
                      </label>
                    </div>
                    <div className="flex gap-2 justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setEditName(user.name);
                          setEditEmail(user.email);
                          setEditPhone(user.phone || "");
                          setEditGender(user.gender || "");
                          setEditDob(user.dob || "");
                          setEditPhotoDataUrl(user.photoDataUrl || null);
                          setIsEditingProfile(false);
                        }}
                        className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-muted/50 transition"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF4D1C] px-3 py-2 text-xs font-medium text-white shadow hover:brightness-105 active:scale-[0.98] disabled:opacity-60 transition"
                      >
                        {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                        Save Changes
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-4">
                    {/* Premium Avatar Header in View Mode */}
                    <div className="flex items-center gap-4 border-b border-border/60 pb-4">
                      {user.photoDataUrl ? (
                        <img
                          src={user.photoDataUrl}
                          alt="Profile Avatar"
                          className="h-16 w-16 rounded-full object-cover border border-[#FF4D1C]/20 shadow-sm"
                        />
                      ) : (
                        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#FF4D1C]/10 text-[#FF4D1C] font-semibold text-lg border border-[#FF4D1C]/20">
                          {String(user.name || "U").slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <p className="font-semibold text-base">{user.name}</p>
                        <p className="text-xs text-muted-foreground">{user.email}</p>
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div className="rounded-lg bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">Full Name</p>
                        <p className="mt-1 font-semibold text-foreground">{user.name}</p>
                      </div>
                      <div className="rounded-lg bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">Email Address</p>
                        <p className="mt-1 font-semibold text-foreground">{user.email}</p>
                      </div>
                      <div className="rounded-lg bg-muted/30 p-3 sm:col-span-2">
                        <p className="text-xs text-muted-foreground">Phone Number</p>
                        <p className="mt-1 font-semibold text-foreground">{user.phone || "Not set"}</p>
                      </div>
                      <div className="rounded-lg bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">Gender</p>
                        <p className="mt-1 font-semibold text-foreground">{user.gender || "Not specified"}</p>
                      </div>
                      <div className="rounded-lg bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">Date of Birth (DOB)</p>
                        <p className="mt-1 font-semibold text-foreground">{user.dob || "Not specified"}</p>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed pt-2">
                      Managed service jobs use confidential contractor net pricing. You only see {brand.productName} retail amounts.
                    </p>
                  </div>
                )}

                <HomeownerSignInMethods />
                <HomeownerCommunicationPreferences />
              </section>
            )}

            {!isHomeownerTabRendered(tab) ? (
              <DashboardTabFallback tab={tab} onGoHome={() => navigateTab("overview")} />
            ) : null}
          </main>
        </div>

        {/* ZIP Prompt Modal */}
        <AnimatePresence>
          {showZipPromptPropertyId !== null && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-2xl space-y-4 text-sm"
              >
                <div className="flex items-center justify-between border-b border-border/60 pb-3">
                  <h3 className="text-lg font-bold tracking-wide text-foreground">Add your ZIP code to give you exact info</h3>
                  <button
                    type="button"
                    onClick={() => setShowZipPromptPropertyId(null)}
                    className="rounded p-1 hover:bg-muted"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <p className="text-muted-foreground leading-relaxed">
                  Please enter your property ZIP code to load location-based cost ranges and regional service rules.
                </p>

                <div className="space-y-3">
                  <label className="grid gap-1.5">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Property ZIP Code</span>
                    <input
                      type="text"
                      required
                      {...zipInputProps()}
                      className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[#FF4D1C] focus:ring-1 focus:ring-[#FF4D1C]/20 text-foreground"
                      value={zipPromptInput}
                      onChange={(e) => setZipPromptInput(normalizeZip(e.target.value))}
                    />
                  </label>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowZipPromptPropertyId(null)}
                    className="rounded-lg border border-border px-4 py-2 hover:bg-muted font-medium text-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy || !isValidUsZip(zipPromptInput)}
                    onClick={() => void handleSaveZipAndProceed()}
                    className="rounded-lg bg-[#FF4D1C] px-4 py-2 font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
                  >
                    {busy ? "Saving..." : "Save & Proceed"}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Address Prompt Modal */}
        <AnimatePresence>
          {showAddressPromptPropertyId !== null && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-2xl space-y-4 text-sm"
              >
                <div className="flex items-center justify-between border-b border-border/60 pb-3">
                  <h3 className="text-lg font-bold tracking-wide text-foreground">Complete Address Details</h3>
                  <button
                    type="button"
                    onClick={closeAddressPrompt}
                    className="rounded p-1 hover:bg-muted"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <p className="text-muted-foreground leading-relaxed">
                  Prior to completing checkout, please provide the full service address details of this property so the dispatched technician can locate you.
                </p>

                <div className="space-y-3">
                  <VerifiedAddressFields
                    idPrefix="address-prompt"
                    addressLine1={addressPromptLine1}
                    addressLine2={addressPromptLine2}
                    city={addressPromptCity}
                    state={addressPromptState}
                    zip={addressPromptZip}
                    onAddressLine1Change={setAddressPromptLine1}
                    onAddressLine2Change={setAddressPromptLine2}
                    onCityChange={setAddressPromptCity}
                    onStateChange={setAddressPromptState}
                    onZipChange={setAddressPromptZip}
                    onVerificationChange={setAddressPromptVerification}
                    disabled={busy}
                  />
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeAddressPrompt}
                    className="rounded-lg border border-border px-4 py-2 hover:bg-muted font-medium text-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy || !addressPromptLine1.trim() || !addressPromptCity.trim() || !normalizeUsStateCode(addressPromptState) || !isValidUsZip(addressPromptZip)}
                    onClick={() => void handleSaveAddressAndProceed()}
                    className="rounded-lg bg-[#FF4D1C] px-4 py-2 font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
                  >
                    {busy ? "Saving..." : "Save Address"}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Add Address Modal */}
        <AnimatePresence>
          {showAddAddressModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="relative z-[60] w-full max-w-md overflow-visible rounded-xl border border-border bg-card p-6 shadow-2xl space-y-4 text-sm"
              >
                <div className="flex items-center justify-between border-b border-border/60 pb-3">
                  <h3 className="text-lg font-bold tracking-wide text-foreground">Add New Address</h3>
                  <button
                    type="button"
                    onClick={closeAddAddressModal}
                    className="rounded p-1 hover:bg-muted"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <p className="text-muted-foreground leading-relaxed">
                  Add your property address details and ZIP code to retrieve exact regional info and matching providers.
                </p>

                <div className="relative z-[60] space-y-3 overflow-visible">
                  <VerifiedAddressFields
                    idPrefix="add-address"
                    addressLine1={modalAddressLine1}
                    addressLine2={modalAddressLine2}
                    city={modalCity}
                    state={modalState}
                    zip={modalZip}
                    onAddressLine1Change={setModalAddressLine1}
                    onAddressLine2Change={setModalAddressLine2}
                    onCityChange={setModalCity}
                    onStateChange={setModalState}
                    onZipChange={setModalZip}
                    onVerificationChange={setModalAddressVerification}
                  />
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeAddAddressModal}
                    className="rounded-lg border border-border px-4 py-2 hover:bg-muted font-medium text-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy || !modalAddressLine1.trim() || !modalCity.trim() || !normalizeUsStateCode(modalState) || !isValidUsZip(modalZip)}
                    onClick={() => void handleSaveAddressModal()}
                    className="rounded-lg bg-[#FF4D1C] px-4 py-2 font-semibold text-white transition hover:brightness-105 disabled:opacity-60"
                  >
                    {busy ? "Saving..." : "Save Address"}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {propertyPickerOpen && (
          <HomeownerPropertySheet
            properties={properties}
            selectedId={primaryProperty?.id ?? null}
            onSelect={selectPrimaryProperty}
            onManage={() => navigateTab("properties")}
            onAdd={() => navigateTab("properties")}
            onClose={() => setPropertyPickerOpen(false)}
          />
        )}

        <HomeownerBottomNav
          tab={tab}
          onHome={() => navigateTab("overview")}
          onJobs={() => openJobsSegment("active")}
          onRequest={openRequestService}
          onInbox={() => navigateTab("inbox")}
          onMore={() => navigateTab("more")}
          inboxBadge={formatBadgeCount(unreadMessages + unreadNotifications)}
        />

        <AiAssessmentAckModal
          open={aiAckOpen}
          busy={aiAckBusy}
          checked={aiAckChecked}
          error={aiAckError}
          onCheckedChange={setAiAckChecked}
          onClose={cancelAiAssessmentAck}
          onContinue={() => void confirmAiAssessmentAck()}
        />

        <AnimatePresence>
          {showPaymentSuccess && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 4 }}
                transition={{ duration: 0.18 }}
                role="dialog"
                aria-modal="true"
                className="w-full max-w-md rounded-2xl border border-emerald-500/25 bg-card p-6 text-center shadow-2xl"
              >
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
                  <CheckCircle className="h-8 w-8" />
                </div>
                <h2 className="mt-4 text-xl font-bold">Payment Successful</h2>
                <p className="mt-2 text-sm text-muted-foreground">Your payment was received successfully.</p>
                <p className="mt-1 text-sm text-muted-foreground">Your professional service request has been submitted to FixBridge.</p>
                <button
                  type="button"
                  onClick={() => {
                    setShowPaymentSuccess(false);
                    setDispatchSuccessMsg(null);
                    setPendingAssessment(null);
                    setPendingServiceRequestId(null);
                    setHireScreenOpen(false);
                    setActiveJob(null);
                    setSelectedJobId(null);
                    setAssessmentMode("diy");
                    setReportPath(null);
                    setStep("intake");
                    setIntakePhase("describe");
                    void refresh();
                    navigateTo({
                      role: "homeowner",
                      tab: "report",
                      reportStep: "intake",
                      intakePhase: "describe",
                      reportPath: null,
                      jobId: null,
                    });
                    window.history.replaceState({}, document.title, window.location.pathname);
                    scrollReportToTop();
                  }}
                  className="mt-6 inline-flex min-w-24 items-center justify-center rounded-xl bg-[#FF4D1C] px-5 py-2.5 text-sm font-semibold text-white shadow-lg hover:brightness-105"
                >
                  OK
                </button>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
        <HomeCareUpgradePrompt
          open={upgradePromptOpen}
          onClose={() => setUpgradePromptOpen(false)}
          onUpgrade={() => {
            setUpgradePromptOpen(false);
            navigateTab("go-pro");
          }}
          onHirePro={
            tab === "report" && step === "intake"
              ? () => {
                  setUpgradePromptOpen(false);
                  void submitIssue("experts");
                }
              : undefined
          }
        />
      </div>
    </ProFeatureProvider>
  );
}