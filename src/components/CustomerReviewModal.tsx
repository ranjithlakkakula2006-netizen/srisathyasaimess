import React, { useEffect, useState } from 'react';
import { X, Star, Utensils, Bike, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { OrderReview } from '../types/restaurant';
import { createReview } from '../services/supabaseService';

interface CustomerReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialOrderNumber?: string;
  initialCustomerName?: string;
  initialOrderedItems?: string[];
  onReviewSubmitted?: (review: OrderReview) => void;
}

const RATING_LABELS = ['', 'Needs Improvement', 'Fair', 'Good', 'Very Good', 'Outstanding!'];

export const CustomerReviewModal: React.FC<CustomerReviewModalProps> = ({
  isOpen,
  onClose,
  initialOrderNumber = '',
  initialCustomerName = '',
  initialOrderedItems = [],
  onReviewSubmitted,
}) => {
  const [customerName, setCustomerName] = useState(initialCustomerName);
  const [rating, setRating] = useState(5);
  const [hoverRating, setHoverRating] = useState(0);
  const [foodTasteRating, setFoodTasteRating] = useState(5);
  const [deliveryRating, setDeliveryRating] = useState(5);
  const [comment, setComment] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (isOpen) {
      setCustomerName(initialCustomerName || '');
      setRating(5);
      setFoodTasteRating(5);
      setDeliveryRating(5);
      setComment('');
      setIsSuccess(false);
      setErrorMessage('');
    }
  }, [isOpen, initialCustomerName, initialOrderNumber]);

  if (!isOpen) return null;

  const cleanOrderedItems = (initialOrderedItems || [])
    .map((item) => String(item || '').trim())
    .filter(Boolean);

  const dishFocusText =
    cleanOrderedItems.length > 0
      ? cleanOrderedItems.slice(0, 2).join(', ') + (cleanOrderedItems.length > 2 ? ` +${cleanOrderedItems.length - 2} more` : '')
      : '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!customerName.trim()) {
      setErrorMessage('Please enter your name');
      return;
    }
    if (!comment.trim()) {
      setErrorMessage('Please share a few words about your ordered food');
      return;
    }

    setIsSubmitting(true);
    try {
      const cleanOrderNumber = initialOrderNumber.trim().replace(/^#/, '');
      const savedReview = await createReview({
        ...(cleanOrderNumber
          ? { order_id: cleanOrderNumber, order_number: cleanOrderNumber }
          : {}),
        ...(cleanOrderedItems.length > 0 ? { ordered_items: cleanOrderedItems } : {}),
        customer_name: customerName.trim(),
        rating,
        comment: comment.trim(),
        food_taste_rating: foodTasteRating,
        delivery_rating: deliveryRating,
      });

      setComment('');
      setRating(5);
      setIsSuccess(true);
      if (onReviewSubmitted && savedReview) {
        onReviewSubmitted(savedReview);
      }

      setTimeout(() => {
        setIsSuccess(false);
        onClose();
      }, 1800);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error submitting feedback');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-stone-950/80 backdrop-blur-xs flex justify-center items-start sm:items-center p-2.5 sm:p-4 py-4 sm:py-8 overscroll-contain">
      <div className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden my-auto sm:my-6">
        {/* Header */}
        <div className="px-6 py-4 bg-stone-900 text-stone-100 flex items-center justify-between border-b border-stone-800">
          <div>
            <span className="text-xs text-amber-400 font-semibold tracking-wider uppercase">
              Sri Sathya Sai Mess
            </span>
            <h2 className="text-lg font-serif font-bold text-stone-50">
              {cleanOrderedItems.length > 0 ? 'Review Your Ordered Food' : 'Write a Food Review'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isSuccess ? (
          <div className="p-8 text-center space-y-3">
            <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold text-stone-900">Thank You for Your Review!</h3>
            <p className="text-xs text-stone-600 leading-relaxed max-w-xs mx-auto">
              Your review is now published in the Reviews section for all customers to see.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs text-stone-700">
            {errorMessage && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Ordered Food Summary Banner */}
            {(initialOrderNumber || cleanOrderedItems.length > 0) && (
              <div className="p-3 bg-[#FAF7F2] border border-[#E5D7C6] rounded-xl space-y-2">
                {initialOrderNumber && (
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-[#5B4632] uppercase tracking-wider">
                      Order #{initialOrderNumber.replace(/^#/, '')}
                    </span>
                    <span className="text-emerald-700 font-semibold">Verified Order</span>
                  </div>
                )}
                {cleanOrderedItems.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[11px] text-stone-600 font-medium block">
                      Reviewing dishes you ordered:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {cleanOrderedItems.map((dish, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#DFCFC0] text-[10px] font-semibold text-[#5B4632]"
                        >
                          <Utensils className="w-2.5 h-2.5 text-[#C8792C]" />
                          <span>{dish}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Customer Name */}
            <div>
              <label className="block text-xs font-semibold text-stone-800 mb-1">
                Your Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Ramesh Reddy"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full px-3 py-2 bg-stone-50 border border-stone-300 rounded-lg text-stone-900 text-xs focus:bg-white focus:outline-hidden focus:border-amber-600"
              />
            </div>

            {/* Overall Star Rating */}
            <div className="space-y-1.5 p-3.5 bg-amber-50/50 rounded-xl border border-amber-200/60 text-center">
              <span className="text-xs font-bold text-stone-800 block">
                Overall Meal Satisfaction <span className="text-red-500">*</span>
              </span>

              <div className="flex items-center justify-center gap-2 py-1">
                {[1, 2, 3, 4, 5].map((star) => {
                  const isFilled = star <= (hoverRating || rating);
                  return (
                    <button
                      key={star}
                      type="button"
                      onMouseEnter={() => setHoverRating(star)}
                      onMouseLeave={() => setHoverRating(0)}
                      onClick={() => setRating(star)}
                      className="p-1 hover:scale-115 transition-transform cursor-pointer"
                    >
                      <Star
                        className={`w-7 h-7 transition-colors ${
                          isFilled
                            ? 'text-amber-500 fill-amber-500'
                            : 'text-stone-300'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              <span className="text-xs font-bold text-amber-900 block min-h-[1rem]">
                {RATING_LABELS[hoverRating || rating]}
              </span>
            </div>

            {/* Sub-ratings */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="p-3 bg-stone-50 rounded-lg border border-stone-200 space-y-1">
                <span className="text-[11px] font-semibold text-stone-700 flex items-center gap-1">
                  <Utensils className="w-3.5 h-3.5 text-amber-600" />
                  Food &amp; Spices
                </span>
                <select
                  value={foodTasteRating}
                  onChange={(e) => setFoodTasteRating(parseInt(e.target.value, 10))}
                  className="w-full px-2 py-1.5 bg-white border border-stone-300 rounded text-xs text-stone-800"
                >
                  <option value={5}>5 ★ - Authentic &amp; Tasty</option>
                  <option value={4}>4 ★ - Very Good</option>
                  <option value={3}>3 ★ - Average</option>
                  <option value={2}>2 ★ - Needs Spices</option>
                  <option value={1}>1 ★ - Unsatisfied</option>
                </select>
              </div>

              <div className="p-3 bg-stone-50 rounded-lg border border-stone-200 space-y-1">
                <span className="text-[11px] font-semibold text-stone-700 flex items-center gap-1">
                  <Bike className="w-3.5 h-3.5 text-amber-600" />
                  Delivery &amp; Packing
                </span>
                <select
                  value={deliveryRating}
                  onChange={(e) => setDeliveryRating(parseInt(e.target.value, 10))}
                  className="w-full px-2 py-1.5 bg-white border border-stone-300 rounded text-xs text-stone-800"
                >
                  <option value={5}>5 ★ - Hot &amp; Fast</option>
                  <option value={4}>4 ★ - Good Time</option>
                  <option value={3}>3 ★ - Average</option>
                  <option value={2}>2 ★ - Slight Delay</option>
                  <option value={1}>1 ★ - Packaging Issue</option>
                </select>
              </div>
            </div>

            {/* Comment */}
            <div>
              <label className="block text-xs font-semibold text-stone-800 mb-1">
                {dishFocusText
                  ? `How was your ${dishFocusText}?`
                  : 'Your Review & Dish Comments'}{' '}
                <span className="text-red-500">*</span>
              </label>
              <textarea
                required
                rows={3}
                placeholder={
                  dishFocusText
                    ? `Share how ${dishFocusText} tasted, portion size, spice level, and freshness...`
                    : 'How was the mutton tenderness, biryani aroma, leaf meal sides, or boti fry? What did you love?'
                }
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="w-full px-3 py-2 bg-stone-50 border border-stone-300 rounded-lg text-stone-900 text-xs focus:bg-white focus:outline-hidden focus:border-amber-600"
              />
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-3 pt-2 border-t border-stone-100">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-4 py-2 text-xs font-semibold text-stone-600 hover:text-stone-900 rounded-lg hover:bg-stone-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 active:scale-95 text-stone-950 font-bold text-xs rounded-lg shadow-sm transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Submitting...</span>
                  </>
                ) : (
                  <span>Submit Review</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
