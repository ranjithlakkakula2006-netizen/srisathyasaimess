import React, { useState, useEffect } from 'react';
import { Star, MessageSquare, ShieldCheck, Utensils, Bike } from 'lucide-react';
import { OrderReview } from '../types/restaurant';
import { loadReviews } from '../services/supabaseService';
import { ScrollReveal } from './ScrollReveal';

interface CustomerReviewsSectionProps {
  onOpenReviewModal: () => void;
  refreshTrigger?: number;
  onReviewsCountChange?: (count: number) => void;
}

export const CustomerReviewsSection: React.FC<CustomerReviewsSectionProps> = ({
  onOpenReviewModal,
  refreshTrigger,
  onReviewsCountChange,
}) => {
  const [reviews, setReviews] = useState<OrderReview[]>([]);
  const [averageRating, setAverageRating] = useState<number>(0);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState(true);
  const [filterRating, setFilterRating] = useState<number | 'all'>('all');

  const fetchReviews = async () => {
    try {
      const list = await loadReviews(true);
      setReviews(list);
      setTotalCount(list.length);
      onReviewsCountChange?.(list.length);
      if (list.length > 0) {
        const avg = list.reduce((sum, r) => sum + Number(r.rating || 5), 0) / list.length;
        setAverageRating(Number(avg.toFixed(1)));
      } else {
        setAverageRating(0);
      }
    } catch (e) {
      console.warn('Failed to load reviews', e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchReviews();
  }, [refreshTrigger]);

  const filtered = filterRating === 'all'
    ? reviews
    : reviews.filter((r) => r.rating === filterRating);

  return (
    <section id="reviews" className="py-14 sm:py-20 bg-[#FAF7F2] border-t border-[#EFE8DF]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Section Header */}
        <ScrollReveal variant="fade-up" delayStep={0}>
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-[#EFE8DF]">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#C8792C] tracking-wider uppercase mb-1">
                <span>Customer Satisfaction</span>
                <span aria-hidden="true">·</span>
                <span>Verified Food Reviews</span>
              </div>
              <h2 className="text-3xl sm:text-4xl font-serif font-bold text-[#5B4632] tracking-tight">
                Customer Love &amp; Reviews
              </h2>
              <p className="text-xs sm:text-sm text-[#4B3929] mt-1 max-w-xl">
                Every customer review shared after ordering is saved here so all patrons can read honest feedback on our meals and curries.
              </p>
            </div>

            {/* Rating Summary Card & Write Review Button */}
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-3 bg-white px-4 py-2.5 rounded-xl border border-[#DFCFC0] shadow-xs">
                <div className="flex items-center text-[#C8792C]">
                  <Star className={`w-5 h-5 ${totalCount > 0 ? 'fill-[#C8792C]' : 'text-stone-300'}`} />
                </div>
                <div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-lg font-bold text-[#5B4632] tabular-nums">
                      {totalCount > 0 ? averageRating.toFixed(1) : '0.0'}
                    </span>
                    <span className="text-xs text-stone-400">/ 5.0</span>
                  </div>
                  <span className="text-[10px] text-[#725941] block">
                    {totalCount} Customer {totalCount === 1 ? 'Review' : 'Reviews'}
                  </span>
                </div>
              </div>

              <button
                onClick={onOpenReviewModal}
                className="px-4 py-2.5 bg-[#C8792C] hover:bg-[#B46A21] active:scale-95 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Leave a Review</span>
              </button>
            </div>
          </div>
        </ScrollReveal>

        {/* Filter Tabs (shown when there are reviews) */}
        {reviews.length > 0 && (
          <ScrollReveal variant="fade-up" delayStep={1}>
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              <button
                onClick={() => setFilterRating('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  filterRating === 'all'
                    ? 'bg-[#5B4632] text-[#F4D9A0] shadow-xs'
                    : 'bg-white border border-[#DFCFC0] text-[#5B4632] hover:bg-[#FAF7F2]'
                }`}
              >
                All Ratings ({reviews.length})
              </button>
              {[5, 4, 3, 2, 1].map((star) => {
                const count = reviews.filter((r) => r.rating === star).length;
                if (star <= 2 && count === 0) return null;
                return (
                  <button
                    key={star}
                    onClick={() => setFilterRating(star)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center gap-1 ${
                      filterRating === star
                        ? 'bg-[#5B4632] text-[#F4D9A0] shadow-xs'
                        : 'bg-white border border-[#DFCFC0] text-[#5B4632] hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <span>{star}</span>
                    <Star className="w-3 h-3 fill-[#F4D9A0] text-[#F4D9A0]" />
                    <span className={filterRating === star ? 'text-[#DFCFC0]' : 'text-stone-400'}>
                      ({count})
                    </span>
                  </button>
                );
              })}
            </div>
          </ScrollReveal>
        )}

        {/* Reviews Grid */}
        {isLoading ? (
          <div className="py-12 flex justify-center text-xs text-stone-500">
            Loading reviews...
          </div>
        ) : reviews.length === 0 ? (
          <div className="py-12 text-center bg-white rounded-2xl border border-[#EFE8DF] p-8 space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-full bg-amber-50 border border-amber-200/70 text-[#C8792C] flex items-center justify-center mx-auto">
              <Star className="w-5 h-5" />
            </div>
            <h3 className="text-base font-serif font-bold text-[#5B4632]">
              No Customer Reviews Yet
            </h3>
            <p className="text-xs text-stone-500 max-w-md mx-auto leading-relaxed">
              Be the first to share your experience! Order your favorite meal and write a review on the order tracking page, or click &ldquo;Leave a Review&rdquo; above.
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center bg-white rounded-xl border border-stone-200 p-6 space-y-2">
            <p className="text-xs text-stone-500">No reviews found for this star rating.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filtered.map((rev, idx) => (
              <ScrollReveal
                key={rev.id}
                variant="card"
                delayStep={(idx % 3) as 0 | 1 | 2}
                className="h-full"
              >
                <div className="bg-white rounded-xl border border-stone-200/90 p-5 shadow-xs [@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:shadow-md transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] flex flex-col justify-between space-y-4 h-full">
                  <div className="space-y-3">
                    {/* Star Rating & Verified Tag */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            className={`w-3.5 h-3.5 ${
                              s <= rev.rating
                                ? 'text-amber-500 fill-amber-500'
                                : 'text-stone-200'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-full flex items-center gap-1 shrink-0">
                        <ShieldCheck className="w-3 h-3 text-emerald-600" />
                        <span>
                          {rev.order_number ? `Order #${rev.order_number}` : 'Verified Customer'}
                        </span>
                      </span>
                    </div>

                    {/* Ordered Food Items Tags */}
                    {Array.isArray(rev.ordered_items) && rev.ordered_items.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {rev.ordered_items.map((dish, dishIdx) => (
                          <span
                            key={dishIdx}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FAF7F2] border border-[#E5D7C6] text-[10px] font-semibold text-[#5B4632]"
                          >
                            <Utensils className="w-2.5 h-2.5 text-[#C8792C] shrink-0" />
                            <span>{dish}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Comment */}
                    <p className="text-xs text-stone-700 leading-relaxed font-normal italic">
                      &ldquo;{rev.comment}&rdquo;
                    </p>

                    {/* Optional sub-ratings */}
                    {(rev.food_taste_rating || rev.delivery_rating) && (
                      <div className="flex flex-wrap items-center gap-3 text-[10px] text-stone-500 pt-0.5">
                        {rev.food_taste_rating && (
                          <span className="inline-flex items-center gap-1">
                            <Utensils className="w-3 h-3 text-amber-600" />
                            Taste: <strong className="text-stone-800">{rev.food_taste_rating}/5</strong>
                          </span>
                        )}
                        {rev.delivery_rating && (
                          <span className="inline-flex items-center gap-1">
                            <Bike className="w-3 h-3 text-amber-600" />
                            Delivery: <strong className="text-stone-800">{rev.delivery_rating}/5</strong>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-3 pt-3 border-t border-stone-100">
                    {/* Customer Info */}
                    <div className="flex items-center justify-between text-xs text-stone-500">
                      <span className="font-bold text-stone-900 not-italic">
                        {rev.customer_name}
                      </span>
                      <span className="text-[11px]">
                        {new Date(rev.created_at).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                    </div>

                    {/* Owner Reply if present */}
                    {rev.owner_reply && (
                      <div className="p-2.5 bg-amber-50/70 rounded-lg border border-amber-200/60 text-[11px] text-stone-800 space-y-1">
                        <div className="flex items-center gap-1 font-bold text-amber-900">
                          <span>Response from Sri Sathya Sai Mess:</span>
                        </div>
                        <p className="text-stone-600 leading-relaxed">
                          {rev.owner_reply}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </ScrollReveal>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
