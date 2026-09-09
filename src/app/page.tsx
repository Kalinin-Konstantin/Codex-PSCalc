import { redirect } from "next/navigation";
import { CalculatorApp } from "../components/calculator-app";
import { AccessStatusPanel, AuthPanel, SupabaseSetupPanel, UserBar } from "../components/auth-panel";
import { AuthRecoveryRedirect } from "../components/auth-recovery-redirect";
import { canUseCalculator, getCurrentProfile, isApprovedAdmin } from "../lib/auth/session";
import { applyCommercialSettings, parseCommercialSettings } from "../lib/commercial-settings";
import { hydrateCalculatorSettings, isCalculationSnapshot, type CalculatorWorkspace, type LoadedCalculation, type SavedCalculationRecord, type SellerRecord } from "../lib/saved-calculations";
import { isSupabaseConfigured } from "../lib/supabase/env";
import { loadRuntimeTariffData } from "../lib/tariff-runtime";
import { buildCalculatorLookupData } from "../lib/calculator-lookups";
import { buildDefaultSettings } from "../lib/tariffs";
import type { CalculatorSettings, TariffData } from "../lib/types";

export const dynamic = "force-dynamic";

type HomeProps = {
  searchParams?: Promise<{
    auth?: string;
    owner?: string;
    seller?: string;
    calculation?: string;
    workspace?: string;
    code?: string;
    token_hash?: string;
    type?: string;
    error?: string;
    error_code?: string;
  }>;
};

export default async function Home({ searchParams }: HomeProps) {
  const params = searchParams ? await searchParams : {};

  if (params.code) {
    redirect(`/auth/callback?code=${encodeURIComponent(params.code)}`);
  }

  if (params.token_hash && params.type === "recovery") {
    redirect(`/auth/confirm?token_hash=${encodeURIComponent(params.token_hash)}&type=recovery`);
  }

  if (params.error || params.error_code) {
    redirect("/account/update-password?status=link_invalid");
  }

  if (!isSupabaseConfigured()) {
    return <SupabaseSetupPanel />;
  }

  const { supabase, profile } = await getCurrentProfile();

  if (!profile) {
    return (
      <>
        <AuthRecoveryRedirect />
        <AuthPanel message={params.auth} />
      </>
    );
  }

  if (!canUseCalculator(profile)) {
    return <AccessStatusPanel profile={profile} />;
  }

  const tariffsPromise = loadRuntimeTariffData(supabase);
  const workspacePromise = loadWorkspace(
    supabase,
    profile.id,
    isApprovedAdmin(profile),
    params,
    tariffsPromise
  );
  const [tariffs, workspace] = await Promise.all([tariffsPromise, workspacePromise]);

  return (
    <>
      <UserBar profile={profile} />
      <CalculatorApp
        key={`${params.owner ?? profile.id}:${params.calculation ?? params.seller ?? "new"}`}
        tariffs={tariffs}
        lookups={buildCalculatorLookupData(tariffs)}
        workspace={workspace}
      />
    </>
  );
}

async function loadWorkspace(
  supabase: Awaited<ReturnType<typeof getCurrentProfile>>["supabase"],
  userId: string,
  isAdmin: boolean,
  params: { owner?: string; seller?: string; calculation?: string; workspace?: string },
  tariffsPromise: Promise<TariffData>
): Promise<CalculatorWorkspace> {
  const ownerId = isAdmin && params.owner ? params.owner : userId;
  const canEdit = ownerId === userId;
  const ownerEmailPromise = loadOwnerEmail(supabase, userId, ownerId, isAdmin);
  const sellersPromise = supabase
    .from("sellers")
    .select("id,owner_id,name")
    .eq("owner_id", ownerId)
    .order("name", { ascending: true });
  const defaultSettingsPromise = loadDefaultSettings(supabase, tariffsPromise);
  const [defaultSettingsForNewCalculation, ownerEmail, { data: sellerRows }] = await Promise.all([
    defaultSettingsPromise,
    ownerEmailPromise,
    sellersPromise
  ]);

  const sellers: SellerRecord[] = (sellerRows ?? []).map((seller) => ({
    id: String(seller.id),
    ownerId: String(seller.owner_id),
    ownerEmail,
    name: String(seller.name)
  }));

  const selectedSellerId = sellers.some((seller) => seller.id === params.seller)
    ? String(params.seller)
    : sellers[0]?.id ?? "";

  const { data: calculationRows } = selectedSellerId
    ? await supabase
        .from("calculations")
        .select("id,seller_id,name,updated_at")
        .eq("owner_id", ownerId)
        .eq("seller_id", selectedSellerId)
        .order("updated_at", { ascending: false })
    : { data: [] };

  const calculations: SavedCalculationRecord[] = (calculationRows ?? []).map((calculation) => ({
    id: String(calculation.id),
    sellerId: String(calculation.seller_id),
    name: String(calculation.name),
    updatedAt: String(calculation.updated_at)
  }));

  const selectedCalculationId = calculations.some((calculation) => calculation.id === params.calculation)
    ? String(params.calculation)
    : "";

  let loadedCalculation: LoadedCalculation | null = null;
  if (selectedCalculationId) {
    const { data } = await supabase
      .from("calculations")
      .select("id,seller_id,name,updated_at,snapshot")
      .eq("owner_id", ownerId)
      .eq("id", selectedCalculationId)
      .maybeSingle();

    if (data && isCalculationSnapshot(data.snapshot)) {
      loadedCalculation = {
        id: String(data.id),
        sellerId: String(data.seller_id),
        name: String(data.name),
        updatedAt: String(data.updated_at),
        snapshot: {
          ...data.snapshot,
          settings: hydrateCalculatorSettings(defaultSettingsForNewCalculation, data.snapshot.settings)
        }
      };
    }
  }

  return {
    sellers,
    calculations,
    defaultSettings: defaultSettingsForNewCalculation,
    ownerId,
    ownerEmail,
    canEdit,
    selectedSellerId,
    selectedCalculationId,
    loadedCalculation,
    notice: params.workspace
  };
}

async function loadDefaultSettings(
  supabase: Awaited<ReturnType<typeof getCurrentProfile>>["supabase"],
  tariffsPromise: Promise<TariffData>
): Promise<CalculatorSettings> {
  const settingsPromise = supabase
    .from("commercial_settings_profiles")
    .select("settings")
    .eq("is_default", true)
    .maybeSingle();
  const [tariffs, { data }] = await Promise.all([tariffsPromise, settingsPromise]);

  const baseSettings = buildDefaultSettings(tariffs);

  return data?.settings ? applyCommercialSettings(baseSettings, parseCommercialSettings(data.settings)) : baseSettings;
}

async function loadOwnerEmail(
  supabase: Awaited<ReturnType<typeof getCurrentProfile>>["supabase"],
  userId: string,
  ownerId: string,
  isAdmin: boolean
): Promise<string | undefined> {
  if (!isAdmin || ownerId === userId) return undefined;

  const { data: ownerProfile } = await supabase
    .from("profiles")
    .select("email")
    .eq("id", ownerId)
    .maybeSingle();

  return ownerProfile?.email ? String(ownerProfile.email) : undefined;
}
