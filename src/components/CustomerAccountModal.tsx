import React, { useState, useEffect } from 'react';
import { useCustomerAuth } from '../context/CustomerAuthContext';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { getCustomerSupabaseClient } from '../lib/supabaseClient';
import { validateDateOfBirth, validateFirstName, validatePhone10Digits } from '../utils/validation';
import { Order } from '../types/restaurant';
import { normalizeOrderRecord } from '../services/supabaseService';
import { handleImgError } from '../utils/imageUrl';
import {
  X,
  Package,
  Calendar,
  Gift,
  Phone,
  Mail,
  User,
  Clock,
  RotateCcw,
  Check,
  Copy,
  Sparkles,
  ShoppingBag,
  LogOut,
  MapPin,
  AlertCircle,
  Save,
  Edit2,
  ShieldCheck,
} from 'lucide-react';

export const CustomerAccountModal: React.FC = () => {
  const {
    customer,
    token,
    isAccountModalOpen,
    accountModalTab,
    closeAccountModal,
    openAccountModal,
    openAuthModal,
    birthdayOffer,
    updateCustomerProfile,
    logout,
  } = useCustomerAuth();

  const { reorderItems } = useCart();
  const { canOrder, notifyOrderBlocked } = useLocation();
  useRestaurantStatus();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [copiedCoupon, setCopiedCoupon] = useState(false);
  const [reorderedId, setReorderedId] = useState<string | null>(null);

  // Profile editing state
  const [isEditingPhone, setIsEditingPhone] = useState(false);
  const [editPhoneValue, setEditPhoneValue] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneSaveMessage, setPhoneSaveMessage] = useState<string | null>(null);

  const [isEditingProfileDetails, setIsEditingProfileDetails] = useState(false);
  const [editFullNameValue, setEditFullNameValue] = useState('');
  const [editDobValue, setEditDobValue] = useState('');
  const [savingProfileDetails, setSavingProfileDetails] = useState(false);
  const [profileDetailsMessage, setProfileDetailsMessage] = useState<string | null>(null);

  useEffect(() => {
    setEditPhoneValue(customer?.whatsapp_number || customer?.phone || '');
    setEditFullNameValue(customer?.full_name || '');
    setEditDobValue(customer?.date_of_birth || '');
  }, [customer?.phone, customer?.whatsapp_number, customer?.full_name, customer?.date_of_birth]);

  useEffect(() => {
    if (isAccountModalOpen && (token || customer)) {
      fetchCustomerOrders();
    }
  }, [isAccountModalOpen, token, customer?.id]);

  const fetchCustomerOrders = async () => {
    if (!customer) return;
    setLoadingOrders(true);
    setOrderError(null);
    try {
      const supabase = await getCustomerSupabaseClient();
      if (!supabase) {
        setOrders([]);
        return;
      }

      const phone = (customer.phone || customer.whatsapp_number || '').replace(/\D/g, '').slice(-10);
      const email = (customer.email || '').trim().toLowerCase();

      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session?.user) {
        const filters = [
          `user_id.eq.${sessionData.session.user.id}`,
          `auth_user_id.eq.${sessionData.session.user.id}`,
          `customer_id.eq.${customer.id}`,
        ];
        if (email) filters.push(`customer_email.ilike.${email}`);
        if (phone.length === 10) filters.push(`customer_phone.ilike.%${phone}%`);

        const { data, error } = await supabase
          .from('orders')
          .select('*, items:order_items(*)')
          .or(filters.join(','))
          .order('created_at', { ascending: false })
          .limit(50);

        if (!error) {
          setOrders((data || []).map(normalizeOrderRecord));
        } else {
          const fallbackFilters: string[] = [];
          if (email) fallbackFilters.push(`customer_email.ilike.${email}`);
          if (phone.length === 10) fallbackFilters.push(`customer_phone.ilike.%${phone}%`);
          if (fallbackFilters.length > 0) {
            const { data: fbData, error: fbErr } = await supabase
              .from('orders')
              .select('*, items:order_items(*)')
              .or(fallbackFilters.join(','))
              .order('created_at', { ascending: false })
              .limit(50);
            if (fbErr) throw fbErr;
            setOrders((fbData || []).map(normalizeOrderRecord));
          } else {
            setOrders([]);
          }
        }
      } else if (phone.length === 10) {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('lookup_orders_by_query', {
          p_query: phone,
        });
        if (!rpcErr && Array.isArray(rpcData)) {
          setOrders(rpcData.map(normalizeOrderRecord));
        } else {
          const { data, error } = await supabase
            .from('orders')
            .select('*, items:order_items(*)')
            .ilike('customer_phone', `%${phone}%`)
            .order('created_at', { ascending: false })
            .limit(50);
          if (!error) setOrders((data || []).map(normalizeOrderRecord));
        }
      } else {
        setOrders([]);
      }
    } catch (e: any) {
      setOrderError(e?.message || 'Unable to load past orders.');
    } finally {
      setLoadingOrders(false);
    }
  };

  const handleCopyCoupon = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCoupon(true);
    setTimeout(() => setCopiedCoupon(false), 2500);
  };

  const handleReorder = (order: Order) => {
    if (!order.items || order.items.length === 0) return;
    if (!canOrder) {
      notifyOrderBlocked(true);
      return;
    }
    setReorderedId(order.id);
    const reorderPayload = order.items.map((i) => ({
      food_item_id: i.food_item_id,
      item_name: i.item_name,
      unit_price: i.unit_price,
      quantity: i.quantity,
    }));
    reorderItems(reorderPayload);
    closeAccountModal();
  };

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const phoneCheck = validatePhone10Digits(editPhoneValue);
    if (!phoneCheck.valid) {
      setPhoneSaveMessage(phoneCheck.error || 'Please enter a valid 10-digit mobile number.');
      return;
    }
    setSavingPhone(true);
    setPhoneSaveMessage(null);
    try {
      const res = await updateCustomerProfile({ phone: phoneCheck.value });
      if (res.success) {
        setIsEditingPhone(false);
        setPhoneSaveMessage('Phone number updated successfully!');
        setTimeout(() => setPhoneSaveMessage(null), 3000);
      } else {
        setPhoneSaveMessage(res.error || 'Failed to update phone number.');
      }
    } catch (err: any) {
      setPhoneSaveMessage(err.message || 'Error updating phone number.');
    } finally {
      setSavingPhone(false);
    }
  };

  const handleSaveProfileDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameCheck = validateFirstName(editFullNameValue);
    if (!nameCheck.valid) {
      setProfileDetailsMessage(nameCheck.error || 'Full Name must be at least 2 characters.');
      return;
    }
    if (editDobValue) {
      const dobCheck = validateDateOfBirth(editDobValue);
      if (!dobCheck.valid) {
        setProfileDetailsMessage(dobCheck.error || 'Please select a valid Date of Birth.');
        return;
      }
    }
    setSavingProfileDetails(true);
    setProfileDetailsMessage(null);
    try {
      const res = await updateCustomerProfile({
        full_name: nameCheck.value,
        date_of_birth: editDobValue || undefined,
      });
      if (res.success) {
        setIsEditingProfileDetails(false);
        setProfileDetailsMessage('Profile details updated!');
        setTimeout(() => setProfileDetailsMessage(null), 3000);
      } else {
        setProfileDetailsMessage(res.error || 'Failed to update profile.');
      }
    } catch (err: any) {
      setProfileDetailsMessage(err.message || 'Error updating profile.');
    } finally {
      setSavingProfileDetails(false);
    }
  };

  if (!isAccountModalOpen || !customer) return null;

  const bdayStatus = birthdayOffer?.birthday_status;
  const totalSpent = orders
    .filter((o) => o.order_status !== 'cancelled' && (o.payment_status === 'paid' || o.payment_method === 'cash_on_delivery'))
    .reduce((sum, o) => sum + (o.final_total || 0), 0);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex justify-center items-start sm:items-center p-2.5 sm:p-4 py-4 sm:py-8 bg-stone-900/80 backdrop-blur-sm animate-fade-in overscroll-contain">
      <div className="relative w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[90vh] my-auto">
        {/* Header Profile Bar */}
        <div className="bg-gradient-to-r from-[#5B4632] via-[#3F3021] to-[#2A1F15] px-6 py-5 text-white flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-13 h-13 rounded-full bg-[#C8792C]/40 border-2 border-[#F4D9A0]/50 flex items-center justify-center shadow-md overflow-hidden text-[#F4D9A0] font-serif text-xl font-bold shrink-0">
              {customer.avatar_url ? (
                <img
                  src={customer.avatar_url}
                  alt={customer.full_name}
                  loading="lazy"
                  onError={handleImgError}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                customer.full_name.charAt(0).toUpperCase()
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-serif text-lg sm:text-xl font-bold tracking-wide">
                  {customer.full_name}
                </h3>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-semibold text-emerald-200 shadow-xs">
                  <svg className="w-3 h-3" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                  Google Verified
                </span>
                {bdayStatus?.isToday && (
                  <span className="px-2 py-0.5 rounded-full bg-[#C8792C]/40 border border-[#F4D9A0]/50 text-[11px] font-bold text-[#F4D9A0] animate-pulse flex items-center gap-1">
                    🎂 Birthday Today!
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#EFE8DF]/80 mt-1">
                <span className="flex items-center gap-1 font-mono">
                  <Mail className="w-3 h-3 text-[#F4D9A0]" /> {customer.email}
                </span>
                {customer.phone && (
                  <>
                    <span>•</span>
                    <span className="flex items-center gap-1 font-mono">
                      <Phone className="w-3 h-3 text-[#F4D9A0]" /> +91 {customer.phone}
                    </span>
                  </>
                )}
                <span>•</span>
                <span className="text-[#F4D9A0] font-medium">{orders.length} order{orders.length === 1 ? '' : 's'} placed</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                await logout();
                openAuthModal('login');
              }}
              className="px-3 py-1.5 text-xs text-[#F4D9A0] hover:text-white bg-white/10 hover:bg-white/20 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
            <button
              onClick={closeAccountModal}
              className="text-stone-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Personalized Birthday Celebration Banner */}
        {birthdayOffer && birthdayOffer.has_birthday_offer && birthdayOffer.coupon && (
          <div className="bg-gradient-to-r from-[#C8792C] via-[#B46A21] to-[#5B4632] text-white px-6 py-4 shadow-inner shrink-0 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center text-2xl shrink-0">
                🎂
              </div>
              <div>
                <h4 className="font-serif font-bold text-base sm:text-lg flex items-center gap-2">
                  {birthdayOffer.greeting_title}
                </h4>
                <p className="text-xs text-amber-100 max-w-xl">
                  {birthdayOffer.greeting_message}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
              <div className="bg-white/10 border border-white/30 rounded-xl px-3 py-1.5 text-center">
                <span className="text-[10px] uppercase tracking-wider text-amber-200 block font-semibold">Coupon Code</span>
                <span className="font-mono font-bold tracking-wider text-sm sm:text-base text-amber-100">
                  {birthdayOffer.coupon.code}
                </span>
              </div>
              <button
                onClick={() => handleCopyCoupon(birthdayOffer.coupon!.code)}
                className="px-3.5 py-2 bg-white text-amber-900 hover:bg-amber-50 font-semibold text-xs rounded-xl shadow-md transition-all flex items-center gap-1.5 shrink-0"
              >
                {copiedCoupon ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Modal Navigation Tabs */}
        <div className="flex border-b border-[#EFE8DF] bg-[#FAF7F2] shrink-0 px-6">
          <button
            onClick={() => openAccountModal('profile')}
            className={`py-3 text-sm font-semibold transition-colors flex items-center gap-2 border-b-2 mr-6 ${
              accountModalTab === 'profile'
                ? 'text-[#C8792C] border-[#C8792C]'
                : 'text-[#5B4632]/70 border-transparent hover:text-[#5B4632]'
            }`}
          >
            <User className="w-4 h-4 text-[#C8792C]" />
            My Profile
          </button>

          <button
            onClick={() => openAccountModal('orders')}
            className={`py-3 text-sm font-semibold transition-colors flex items-center gap-2 border-b-2 mr-6 ${
              accountModalTab === 'orders'
                ? 'text-[#C8792C] border-[#C8792C]'
                : 'text-[#5B4632]/70 border-transparent hover:text-[#5B4632]'
            }`}
          >
            <Package className="w-4 h-4 text-[#C8792C]" />
            Previous Orders
            <span className="ml-1 px-1.5 py-0.2 bg-[#EFE8DF] text-[#5B4632] rounded-full text-xs font-mono">
              {orders.length}
            </span>
          </button>

          <button
            onClick={() => openAccountModal('birthday')}
            className={`py-3 text-sm font-semibold transition-colors flex items-center gap-2 border-b-2 ${
              accountModalTab === 'birthday'
                ? 'text-[#C8792C] border-[#C8792C]'
                : 'text-[#5B4632]/70 border-transparent hover:text-[#5B4632]'
            }`}
          >
            <Gift className="w-4 h-4 text-[#C8792C]" />
            Birthday Rewards
            {birthdayOffer?.has_birthday_offer && (
              <span className="w-2 h-2 rounded-full bg-[#C8792C]"></span>
            )}
          </button>
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-6 bg-stone-50/50">
          {/* TAB 1: MY PROFILE (Direct Google Profile display) */}
          {accountModalTab === 'profile' && (
            <div className="space-y-5">
              {/* Profile Card */}
              <div className="bg-white rounded-2xl border border-stone-200 p-6 shadow-sm space-y-5">
                <div className="flex items-center justify-between border-b border-stone-100 pb-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-14 h-14 rounded-full border-2 border-amber-400/60 overflow-hidden shadow-sm shrink-0">
                      {customer.avatar_url ? (
                        <img
                          src={customer.avatar_url}
                          alt={customer.full_name}
                          loading="lazy"
                          onError={handleImgError}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-full h-full bg-amber-700 text-white flex items-center justify-center font-bold text-xl">
                          {customer.full_name.charAt(0).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div>
                      <h4 className="font-serif text-lg font-bold text-stone-900">
                        {customer.full_name}
                      </h4>
                      <p className="text-xs text-stone-500 font-mono">
                        {customer.email}
                      </p>
                    </div>
                  </div>

                  <span className="px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-xs font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Verified Google Account
                  </span>
                </div>

                {/* Lifetime Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 bg-amber-50/60 rounded-xl border border-amber-200/80">
                    <span className="text-[11px] text-amber-800 font-medium block">Total Orders</span>
                    <span className="text-xl font-bold font-serif text-amber-950 mt-0.5 block">
                      {orders.length}
                    </span>
                  </div>

                  <div className="p-3.5 bg-emerald-50/60 rounded-xl border border-emerald-200/80">
                    <span className="text-[11px] text-emerald-800 font-medium block">Total Spent</span>
                    <span className="text-xl font-bold font-serif text-emerald-950 mt-0.5 block">
                      ₹{totalSpent}
                    </span>
                  </div>

                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 col-span-2 sm:col-span-1">
                    <span className="text-[11px] text-stone-500 font-medium block">Session Status</span>
                    <span className="text-xs font-semibold text-emerald-700 mt-1 block">
                      Signed In Permanently
                    </span>
                  </div>
                </div>

                {/* Details Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-stone-400 font-medium">Full Name</span>
                      {!isEditingProfileDetails && (
                        <button
                          type="button"
                          onClick={() => setIsEditingProfileDetails(true)}
                          className="text-xs text-amber-700 hover:text-amber-900 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit2 className="w-3 h-3" />
                          <span>Edit Profile</span>
                        </button>
                      )}
                    </div>
                    {isEditingProfileDetails ? (
                      <form onSubmit={handleSaveProfileDetails} className="mt-1.5 space-y-2">
                        <input
                          type="text"
                          required
                          value={editFullNameValue}
                          onChange={(e) => setEditFullNameValue(e.target.value)}
                          placeholder="Full Name"
                          className="w-full px-3 py-1.5 border border-stone-300 rounded-lg text-xs text-stone-900 focus:outline-none focus:border-amber-600"
                        />
                        <div className="flex items-center gap-2">
                          <input
                            type="date"
                            max={new Date().toISOString().split('T')[0]}
                            value={editDobValue}
                            onChange={(e) => setEditDobValue(e.target.value)}
                            className="flex-1 px-3 py-1.5 border border-stone-300 rounded-lg text-xs text-stone-900 focus:outline-none focus:border-amber-600"
                          />
                          <button
                            type="submit"
                            disabled={savingProfileDetails}
                            className="px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded-lg font-semibold text-xs transition flex items-center gap-1 cursor-pointer"
                          >
                            <Save className="w-3 h-3" />
                            <span>{savingProfileDetails ? 'Saving...' : 'Save'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditingProfileDetails(false);
                              setEditFullNameValue(customer.full_name || '');
                              setEditDobValue(customer.date_of_birth || '');
                            }}
                            className="px-2 py-1.5 text-stone-500 hover:text-stone-800 text-xs font-medium cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                        {profileDetailsMessage && (
                          <p className={`text-[11px] ${profileDetailsMessage.includes('updated') ? 'text-emerald-600' : 'text-red-600'}`}>
                            {profileDetailsMessage}
                          </p>
                        )}
                      </form>
                    ) : (
                      <>
                        <span className="font-semibold text-stone-800 text-sm">{customer.full_name}</span>
                        {profileDetailsMessage && (
                          <p className="text-[11px] text-emerald-600 mt-1">{profileDetailsMessage}</p>
                        )}
                      </>
                    )}
                  </div>

                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium">Email Address</span>
                    <span className="font-semibold text-stone-800 text-sm font-mono break-all">{customer.email}</span>
                  </div>

                  {/* Date of Birth Field */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-amber-600" /> Date of Birth
                    </span>
                    <span className="font-semibold text-stone-800 text-sm font-mono">
                      {customer.date_of_birth
                        ? /^(\d{4})-(\d{2})-(\d{2})$/.test(customer.date_of_birth)
                          ? customer.date_of_birth.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1')
                          : customer.date_of_birth
                        : 'Not set yet'}
                    </span>
                    <span className="text-[10px] text-amber-700 block mt-0.5">
                      🎂 Eligible for exclusive Birthday Club offers
                    </span>
                  </div>

                  {/* Customer ID Field */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-amber-600" /> Customer ID
                    </span>
                    <span className="font-semibold text-stone-800 text-xs font-mono break-all select-all">
                      {customer.auth_user_id || customer.id}
                    </span>
                  </div>

                  {/* Registration Date & Time */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-600" /> Registration Date &amp; Time
                    </span>
                    <span className="font-semibold text-stone-800 text-sm font-mono">
                      {(customer.registration_date || customer.created_at)
                        ? new Date(customer.registration_date || customer.created_at).toLocaleDateString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })
                        : '—'}
                    </span>
                    {(customer.registration_date || customer.created_at) && (
                      <span className="text-[11px] text-stone-600 font-mono block mt-0.5">
                        Time:{' '}
                        {new Date(customer.registration_date || customer.created_at).toLocaleTimeString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        }).toUpperCase()}
                      </span>
                    )}
                  </div>

                  {/* Profile Creation & Last Login */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200">
                    <span className="text-stone-400 block mb-1 font-medium flex items-center gap-1">
                      <Clock className="w-3 h-3 text-emerald-600" /> Last Login Date &amp; Time
                    </span>
                    <span className="font-semibold text-stone-800 text-sm font-mono">
                      {(customer.last_login || customer.last_login_at)
                        ? new Date((customer.last_login || customer.last_login_at)!).toLocaleString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : 'Active now'}
                    </span>
                    {customer.created_at && (
                      <span className="text-[10px] text-stone-500 block mt-0.5">
                        Profile created:{' '}
                        {new Date(customer.created_at).toLocaleDateString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                    )}
                  </div>

                  {/* Delivery Phone Number with Edit */}
                  <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 sm:col-span-2">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-stone-400 font-medium">Mobile Number</span>
                      {!isEditingPhone && (
                        <button
                          type="button"
                          onClick={() => setIsEditingPhone(true)}
                          className="text-xs text-amber-700 hover:text-amber-900 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit2 className="w-3 h-3" />
                          {(customer.whatsapp_number || customer.phone) ? 'Edit' : 'Add Phone for Delivery'}
                        </button>
                      )}
                    </div>

                    {isEditingPhone ? (
                      <form onSubmit={handleSavePhone} className="mt-2 space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-2 bg-stone-200 text-stone-700 rounded-lg font-mono text-xs font-bold">
                            +91
                          </span>
                          <input
                            type="tel"
                            maxLength={10}
                            placeholder="Enter 10-digit mobile number"
                            value={editPhoneValue}
                            onChange={(e) => setEditPhoneValue(e.target.value.replace(/\D/g, ''))}
                            className="flex-1 px-3 py-2 border border-stone-300 rounded-lg text-xs font-mono focus:outline-none focus:border-amber-600"
                            autoFocus
                          />
                          <button
                            type="submit"
                            disabled={savingPhone}
                            className="px-3.5 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-lg font-semibold text-xs transition flex items-center gap-1 cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            {savingPhone ? 'Saving...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditingPhone(false);
                              setEditPhoneValue(customer.whatsapp_number || customer.phone || '');
                            }}
                            className="px-2.5 py-2 text-stone-500 hover:text-stone-800 text-xs font-medium cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                        {phoneSaveMessage && (
                          <p className={`text-xs ${phoneSaveMessage.includes('success') ? 'text-emerald-600' : 'text-red-600'}`}>
                            {phoneSaveMessage}
                          </p>
                        )}
                      </form>
                    ) : (
                      <div className="flex items-center justify-between mt-0.5">
                        <span className="font-semibold text-stone-800 text-sm font-mono">
                          {(customer.whatsapp_number || customer.phone) ? `+91 ${customer.whatsapp_number || customer.phone}` : (
                            <span className="text-stone-400 italic font-sans font-normal">Not added yet (added at checkout)</span>
                          )}
                        </span>
                        {(customer.whatsapp_number || customer.phone) && (
                          <span className="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-medium">
                            Saved permanently
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  onClick={() => openAccountModal('orders')}
                  className="p-4 bg-white rounded-xl border border-stone-200 hover:border-amber-400 hover:shadow-sm transition text-left flex items-center gap-3 group"
                >
                  <div className="w-10 h-10 rounded-xl bg-amber-50 group-hover:bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <Package className="w-5 h-5" />
                  </div>
                  <div>
                    <h5 className="font-semibold text-stone-800 text-xs group-hover:text-amber-800">
                      View Order History ({orders.length})
                    </h5>
                    <p className="text-[11px] text-stone-500">
                      Track and reorder your past meals
                    </p>
                  </div>
                </button>

                <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center justify-between">
                  <div>
                    <p className="font-bold">Need assistance with an order?</p>
                    <p className="text-stone-600">Call restaurant counter: 08728-222338</p>
                  </div>
                  <a
                    href="tel:08728222338"
                    className="px-3.5 py-1.5 bg-amber-700 text-white rounded-lg font-semibold hover:bg-amber-800 transition shrink-0"
                  >
                    Call Mess
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PREVIOUS ORDERS */}
          {accountModalTab === 'orders' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-serif text-lg font-bold text-stone-800">Your Order History</h4>
                  <p className="text-xs text-stone-500">
                    Orders saved directly in your Google account ({customer.email}).
                  </p>
                </div>
                <button
                  onClick={fetchCustomerOrders}
                  disabled={loadingOrders}
                  className="text-xs text-amber-700 hover:text-amber-900 font-medium flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {loadingOrders && orders.length === 0 ? (
                <div className="py-12 text-center text-stone-400 text-sm">
                  <div className="w-8 h-8 border-2 border-amber-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                  Loading your orders...
                </div>
              ) : orderError ? (
                <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <span>{orderError}</span>
                </div>
              ) : orders.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-stone-200 shadow-sm">
                  <ShoppingBag className="w-12 h-12 text-stone-300 mx-auto mb-3" />
                  <h5 className="font-serif font-bold text-stone-700 text-base">No Orders Placed Yet</h5>
                  <p className="text-xs text-stone-500 mt-1 max-w-sm mx-auto">
                    Taste authentic military mess curries, biryanis, and hearty meals made fresh daily. Your placed orders will automatically be saved here.
                  </p>
                  <button
                    onClick={closeAccountModal}
                    className="mt-4 px-5 py-2.5 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded-xl shadow-md transition"
                  >
                    Browse Our Menu & Order
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {orders.map((order) => {
                    const isNewOrPreparing = order.order_status === 'new' || order.order_status === 'preparing';
                    const isDelivered = order.order_status === 'delivered';
                    const isPaid = order.payment_status === 'paid';

                    return (
                      <div
                        key={order.id}
                        className="bg-white rounded-2xl border border-stone-200 shadow-sm p-4 sm:p-5 hover:border-amber-300 transition-all"
                      >
                        {/* Order Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="font-mono font-bold text-sm text-stone-900">
                              #{order.order_number}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider ${
                                isDelivered
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : isNewOrPreparing
                                  ? 'bg-amber-100 text-amber-800 animate-pulse'
                                  : 'bg-stone-100 text-stone-700'
                              }`}
                            >
                              {order.order_status.replace(/_/g, ' ')}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                isPaid ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {order.payment_method === 'razorpay_online' ? 'Online (Paid)' : 'Cash on Delivery'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs text-stone-500">
                            <Clock className="w-3.5 h-3.5 text-stone-400" />
                            <span>
                              {new Date(order.created_at).toLocaleDateString('en-IN', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        </div>

                        {/* Customer Identity Linked to Order */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-600 pt-2.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-stone-800">
                            <User className="w-3 h-3 text-amber-700" />
                            {order.customer_name || customer.full_name}
                          </span>
                          {(order.customer_email || customer.email) && (
                            <span className="inline-flex items-center gap-1 font-mono text-stone-500">
                              <Mail className="w-3 h-3 text-amber-700" />
                              {order.customer_email || customer.email}
                            </span>
                          )}
                        </div>

                        {/* Items summary */}
                        <div className="py-3 space-y-1.5">
                          {order.items?.map((item, idx) => (
                            <div key={idx} className="flex items-center justify-between text-xs text-stone-700">
                              <span className="flex items-center gap-2">
                                <span className="font-semibold text-amber-900">{item.quantity}x</span>
                                <span>{item.item_name}</span>
                              </span>
                              <span className="font-mono text-stone-600">
                                ₹{item.unit_price * item.quantity}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Order Address & Reorder */}
                        <div className="border-t border-stone-100 pt-3 flex flex-wrap items-center justify-between gap-3">
                          <div className="text-xs text-stone-500 max-w-sm">
                            <span className="flex items-center gap-1 text-[11px] text-stone-400 mb-0.5">
                              <MapPin className="w-3 h-3" /> Delivery to:
                            </span>
                            <p className="truncate text-stone-700 font-medium">{order.delivery_address}</p>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="text-right">
                              <span className="text-[10px] text-stone-400 block uppercase">Total Paid</span>
                              <span className="font-serif font-bold text-base text-stone-900">
                                ₹{order.final_total}
                              </span>
                            </div>

                            <button
                              onClick={() => handleReorder(order)}
                              className="px-3.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm active:scale-95"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                              Reorder
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: BIRTHDAY REWARDS */}
          {accountModalTab === 'birthday' && (
            <div className="space-y-5">
              <div className="bg-gradient-to-br from-amber-50 via-orange-50 to-amber-100/60 rounded-2xl border border-amber-200/80 p-6">
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-12 h-12 rounded-full bg-amber-500 text-white flex items-center justify-center text-2xl shadow-md">
                    🎂
                  </div>
                  <div>
                    <h4 className="font-serif text-lg font-bold text-amber-950">
                      Sri Sathya Sai Mess Birthday Club
                    </h4>
                    <p className="text-xs text-amber-800">
                      Celebrate your special day with authentic Telangana & Military Mess delicacies.
                    </p>
                  </div>
                </div>

                <p className="text-xs text-stone-700 leading-relaxed">
                  Every year around your birthday, Sri Sathya Sai Mess treats you with celebratory discounts and chef specials! Our system automatically prepares your unique coupon code 3 days in advance and on your birthday.
                </p>

                {birthdayOffer?.coupon && (
                  <div className="mt-4 bg-white/90 rounded-xl p-4 border border-amber-200 shadow-sm space-y-3">
                    <div className="flex items-center justify-between text-xs border-b border-amber-100 pb-2">
                      <span className="text-stone-500 font-medium">Coupon Status:</span>
                      <span className="font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full uppercase tracking-wider text-[10px]">
                        {birthdayOffer.coupon.status}
                      </span>
                    </div>

                    <div className="pt-1">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-semibold text-stone-700">Active Coupon Code:</span>
                        <span className="text-[10px] text-stone-500 font-medium">
                          Min Order: ₹{birthdayOffer.coupon.min_order_value}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 font-mono font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 text-center text-sm tracking-wider">
                          {birthdayOffer.coupon.code}
                        </div>
                        <button
                          onClick={() => handleCopyCoupon(birthdayOffer.coupon!.code)}
                          className="px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-semibold transition flex items-center gap-1.5 shadow-sm"
                        >
                          {copiedCoupon ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedCoupon ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Owner promise */}
              <div className="bg-white rounded-2xl border border-stone-200 p-5 text-xs text-stone-600 space-y-2">
                <h5 className="font-serif font-bold text-stone-800 text-sm flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-600" />
                  Our Traditional Quality Promise
                </h5>
                <p>
                  At Sri Sathya Sai Mess, we consider every patron part of our extended family. Our kitchen prepares every dish using pure cold-pressed groundnut oil, stone-ground spices, and traditional recipes without artificial colors or preservatives.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
