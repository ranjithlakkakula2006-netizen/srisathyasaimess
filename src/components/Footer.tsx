import React from 'react';
import { Phone, MapPin, Clock, ShieldCheck, Heart } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ScrollReveal } from './ScrollReveal';

interface FooterProps {
  onOpenAdmin: () => void;
  onOpenTrackOrder: () => void;
}

export const Footer: React.FC<FooterProps> = ({ onOpenAdmin, onOpenTrackOrder }) => {
  const { isAuthenticated: isOwnerAuthenticated } = useAuth();

  return (
    <footer id="about" className="bg-[#2A1F15] text-[#EFE8DF] border-t border-[#5B4632]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Col 1: Brand & Bio */}
          <ScrollReveal variant="fade-up" delayStep={0} className="md:col-span-2">
            <div className="space-y-3">
              <h3 className="text-xl font-serif font-bold text-[#F4D9A0]">
                Sri Sathya Sai Mess
              </h3>
              <p className="text-xs text-[#DFCFC0] max-w-sm leading-relaxed">
                Serving unmatched South Indian military & homestyle food with uncompromising tradition. Fresh stone-ground masalas, fiery curries, tender meats, and unlimited banana leaf meal service.
              </p>
              <div className="pt-2 flex items-center gap-2 text-xs text-[#DFCFC0]">
                <span className="font-semibold text-white">FSSAI Certified</span>
                <span aria-hidden="true">·</span>
                <span>100% Halal Meats</span>
                <span aria-hidden="true">·</span>
                <span>Pure Cold-Pressed Oils</span>
              </div>
            </div>
          </ScrollReveal>

          {/* Col 2: Mess Timings & Location */}
          <ScrollReveal variant="fade-up" delayStep={1}>
            <div className="space-y-3 text-xs">
              <h4 className="font-bold text-[#F4D9A0] uppercase tracking-wider text-[11px]">
                Kitchen Timings & Location
              </h4>
              <div className="space-y-2.5 text-[#DFCFC0]">
                <div className="flex items-start gap-2">
                  <Clock className="w-4 h-4 text-[#C8792C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-white font-semibold">Lunch Time</p>
                    <p className="text-[#F4D9A0] font-bold text-xs sm:text-sm">
                      11:00 AM – 7:00 PM
                      <span className="sr-only">11:00 PM-7:00PM</span>
                    </p>
                    <p className="text-[11px] text-[#DFCFC0] mt-0.5">Continuous daytime lunch service</p>
                  </div>
                </div>
                <div className="flex items-start gap-2 pt-1">
                  <MapPin className="w-4 h-4 text-[#C8792C] shrink-0 mt-0.5" />
                  <p className="text-[#DFCFC0] leading-relaxed">
                    Hyderabad to Warangal High Road, Bhuvanagiri, Aler, Pincode: 508101
                  </p>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <Phone className="w-4 h-4 text-[#C8792C] shrink-0" />
                  <a
                    href="tel:+919701576804"
                    className="hover:text-[#F4D9A0] transition-colors font-semibold text-white tracking-wide"
                  >
                    +91 97015 76804
                  </a>
                </div>
              </div>
            </div>
          </ScrollReveal>

          {/* Col 3: Quick Navigation */}
          <ScrollReveal variant="fade-up" delayStep={2}>
            <div className="space-y-3 text-xs">
            <h4 className="font-bold text-[#F4D9A0] uppercase tracking-wider text-[11px]">
              Quick Links
            </h4>
            <ul className="space-y-2 text-[#DFCFC0]">
              <li>
                <a href="#menu" className="hover:text-[#F4D9A0] transition-colors">
                  Order Food Online
                </a>
              </li>
              <li>
                <a href="#specialties" className="hover:text-[#F4D9A0] transition-colors">
                  Today's Mess Specials
                </a>
              </li>
              <li>
                <button
                  onClick={onOpenTrackOrder}
                  className="hover:text-[#F4D9A0] transition-colors cursor-pointer text-left"
                >
                  Order History & Tracking
                </button>
              </li>
              <li>
                <button
                  onClick={onOpenAdmin}
                  className="hover:text-[#F4D9A0] transition-colors cursor-pointer text-left flex items-center gap-1.5 text-white font-medium"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#C8792C]" />
                  <span>Admin Dashboard & Orders</span>
                </button>
              </li>
            </ul>
            </div>
          </ScrollReveal>
        </div>

        {/* Bottom Bar */}
        <ScrollReveal variant="fade" delayStep={2}>
          <div className="mt-12 pt-6 border-t border-[#5B4632]/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#DFCFC0]/70">
            <p>© {new Date().getFullYear()} Sri Sathya Sai Mess. All rights reserved.</p>
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              <span>Prices in Indian Rupees (₹)</span>
              <span aria-hidden="true">·</span>
              <span>Razorpay Secure Payments</span>
              <span aria-hidden="true">·</span>
              <span>WhatsApp Notifications</span>
            </div>
          </div>
        </ScrollReveal>
      </div>
    </footer>
  );
};
