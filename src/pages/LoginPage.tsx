import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChefHat, ClipboardList, LogIn, LogOut, Receipt, Store, UtensilsCrossed } from 'lucide-react';
import { useRestaurant } from '../context/RestaurantContext';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { StaffJwtAuthPanel } from '../components/StaffJwtAuthPanel';

const setupSchema = z.object({
  name: z.string().min(2, 'Restaurant name is required').max(100),
  address: z.string().min(2, 'Address is required').max(200),
  phone: z.string().min(5, 'Contact phone is required').max(30),
});

type SetupFormValues = z.infer<typeof setupSchema>;

export const LoginPage: React.FC = () => {
  const { user, authReady, loadingWorkspace, syncError, signInWithGoogle, logout, createRestaurant, refreshSync } =
    useRestaurant();
  const [authError, setAuthError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [authMode, setAuthMode] = useState<'GOOGLE' | 'JWT'>('GOOGLE');

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SetupFormValues>({
    resolver: zodResolver(setupSchema),
    defaultValues: {
      name: 'Bhatti & Hearth',
      address: 'Thamel, Kathmandu',
      phone: '+977-9801000000',
    },
  });

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    }
  };

  const onCreateRestaurant = async (values: SetupFormValues) => {
    setAuthError(null);
    setCreating(true);
    try {
      await createRestaurant(values);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to initialize restaurant.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#111827] flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Bhatti &amp; Hearth
          </span>
          <div className="flex items-center gap-3">
            <PWAInstallButton variant="compact" />
            {user && (
              <button
                type="button"
                onClick={() => void logout()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Context & Capabilities */}
          <section className="order-2 lg:order-1 lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-[#0F6E56] tracking-wide">
                Nepal Restaurant Operations · Smartphone-First
              </p>
              <h1 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Run tables, live kitchen rounds, consolidated NPR billing, and recipe stock from two phones.
              </h1>
              <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                Built for peak-hour service without POS terminals or kitchen displays. Real-time synchronization keeps the
                owner&apos;s counter and cook&apos;s station locked in step.
              </p>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <UtensilsCrossed className="w-4 h-4 text-[#0F6E56]" />
                    <span>Continuous Table Sessions</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Add unlimited rounds per table, transfer parties, and settle consolidated bills with Cash, Fonepay,
                    eSewa, or Khalti.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <ChefHat className="w-4 h-4 text-amber-700" />
                    <span>Live Kitchen Queue</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Large touch controls, live prep timers, audio order chime, 86 item toggles, and kitchen wastage
                    tracking.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <ClipboardList className="w-4 h-4 text-[#0F6E56]" />
                    <span>Recipe Stock Ledger</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Reserve ingredients on acceptance, consume once on preparation, and release automatically if
                    cancelled.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#F8F9FA] border border-slate-200/80">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Receipt className="w-4 h-4 text-[#0F6E56]" />
                    <span>Exact Paisa &amp; Nepal VAT</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Integer-paisa totals, Asia/Kathmandu reporting dates, split payments, and immutable refund logs.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-200 flex items-center gap-3 text-xs text-slate-500">
              <span>5 dining tables ready</span>
              <span aria-hidden="true">·</span>
              <span>Installable Android &amp; iOS PWA</span>
              <span aria-hidden="true">·</span>
              <span>Role-based access control</span>
            </div>
          </section>

          {/* Right Auth / Onboarding Card */}
          <section className="order-1 lg:order-2 lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-center">
            {!authReady || loadingWorkspace ? (
              <div className="py-12 text-center space-y-3">
                <div className="w-8 h-8 border-2 border-[#0F6E56] border-t-transparent rounded-full animate-spin mx-auto" />
                <p className="text-sm text-slate-600">Connecting to restaurant workspace…</p>
              </div>
            ) : !user ? (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Staff Sign In</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Owners and kitchen staff sign in with Google for live Firestore sync or with email &amp; password JWT.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100" role="tablist" aria-label="Sign-in method">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'GOOGLE'}
                    onClick={() => setAuthMode('GOOGLE')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      authMode === 'GOOGLE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Google Workspace
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'JWT'}
                    onClick={() => setAuthMode('JWT')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                      authMode === 'JWT' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Password &amp; JWT
                  </button>
                </div>

                {authMode === 'GOOGLE' ? (
                  <>
                    {(authError || syncError) && (
                      <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                        {authError || syncError}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleGoogleSignIn()}
                      className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#0F6E56] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0c5945] active:scale-[0.99] transition-all"
                    >
                      <LogIn className="w-4 h-4" />
                      Continue with Google
                    </button>

                    <p className="text-xs text-slate-500 leading-relaxed">
                      Invited cooks are linked automatically on sign-in. New restaurant owners can initialize 5 tables,
                      Nepali menu items, and opening stock in one step.
                    </p>
                  </>
                ) : (
                  <StaffJwtAuthPanel />
                )}
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <div className="flex items-center gap-2 text-[#0F6E56] text-xs font-semibold">
                    <Store className="w-4 h-4" />
                    <span>Signed in as {user.email}</span>
                  </div>
                  <h2 className="mt-1 text-xl font-bold text-slate-900">Launch Your Restaurant</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Initialize your 5 dining tables, Nepali menu, recipes, and opening ingredient stock. If you are a
                    cook waiting for an invite, ask the owner to invite your email and tap Check Invites.
                  </p>
                </div>

                {(authError || syncError) && (
                  <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                    {authError || syncError}
                  </div>
                )}

                <form onSubmit={handleSubmit(onCreateRestaurant)} className="space-y-3.5">
                  <div>
                    <label htmlFor="rest-name" className="block text-xs font-medium text-slate-700 mb-1">
                      Restaurant Name
                    </label>
                    <input
                      id="rest-name"
                      type="text"
                      {...register('name')}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0F6E56]"
                    />
                    {errors.name && <p className="mt-1 text-xs text-red-700">{errors.name.message}</p>}
                  </div>

                  <div>
                    <label htmlFor="rest-address" className="block text-xs font-medium text-slate-700 mb-1">
                      Location / Address
                    </label>
                    <input
                      id="rest-address"
                      type="text"
                      {...register('address')}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0F6E56]"
                    />
                    {errors.address && <p className="mt-1 text-xs text-red-700">{errors.address.message}</p>}
                  </div>

                  <div>
                    <label htmlFor="rest-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      Contact Phone
                    </label>
                    <input
                      id="rest-phone"
                      type="text"
                      {...register('phone')}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0F6E56]"
                    />
                    {errors.phone && <p className="mt-1 text-xs text-red-700">{errors.phone.message}</p>}
                  </div>

                  <button
                    type="submit"
                    disabled={creating}
                    className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-60 transition-colors"
                  >
                    {creating ? 'Initializing 5 Tables & Menu…' : 'Initialize Restaurant Workspace'}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={refreshSync}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Check Pending Staff Invites
                </button>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
