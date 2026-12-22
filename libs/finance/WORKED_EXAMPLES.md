# Kich ban tinh tay (doi chieu voi thu vien)

Quy uoc: lam tron tien 8 chu so thap phan, HALF_EVEN; hop dong vang XAU: contract_size = 100, margin_rate = 0.05,
commission_per_lot = 3 moi chieu; tai khoan: margin_call_level = 100, stop_out_level = 50.
Tai khoan so: CASH(client_cash)=1, CLR(clearing)=2, PNL=3, FEES=4, vi IB 11,12,13.

1. Nap 10000. Ledger: CASH +10000, CLR -10000. So du CASH = 10000.
2. Rut 2500.5 (con du): CASH -2500.5, CLR +2500.5. So du CASH = 7499.5. Rut 7499.50000001 se bi would_overdraw.
3. Mo mua 0.5 lot vang @2000: ky quy = 0.5 * 100 * 2000 * 0.05 = 5000. Balance 10000, chua lai lo: equity 10000,
   free_margin = 10000 - 5000 = 5000, level = 10000/5000*100 = 200% -> ok. Lenh them can ky quy 4998.5 + phi 1.5 = 5000 <= 5000 -> du; phi 1.50000001 -> khong du.
4. Dong mua @2010: gross = (2010-2000) * 0.5 * 100 * (+1) = 500. Phi 2 chieu = 0.5*3*2 = 3. Net = 497.
   Dong @1990: gross = -500; net = -503.
5. Vi the ban 0.5 lot @2000, dong @1990: gross = (1990-2000) * 0.5 * 100 * (-1) = +500; dong @2010 = -500.
6. SL/TP mua entry 2000: hop le khi sl < 2000 < tp (vd 1990/2020). Gia 1990 -> 'sl'; gia 2020 -> 'tp'. Ban entry 2000: sl 2010 / tp 1980; gia 2010 -> 'sl'; 1980 -> 'tp'.
7. Margin call: balance 10000, margin_used 5000. Lo chua chot -5000 -> equity 5000, level = 5000/5000*100 = 100% -> margin_call (bien: <= 100).
   Lo -4999.99999999 -> equity 5000.00000001 -> ok. Lo -7000 -> equity 3000, level 60% -> margin_call.
8. Stop-out: lo -7500 -> equity 2500, level 50% -> stop_out (bien: <= 50). Lo -7499.99999999 -> equity 2500.00000001 -> margin_call.
9. Stop-out nhieu vi the: balance 10000; A(id1, margin 5000, pnl -6000), B(id2, 3000, -2000), C(id3, 2000, +500).
   equity = 10000-6000-2000+500 = 2500; margin_used = 10000; level 25% -> stop_out.
   Dong A (lo lon nhat): margin_used 5000 -> level 2500/5000*100 = 50% -> van stop_out. Dong B: margin_used 2000 -> 125% -> ok. Dung. Ket qua [1, 2].
10. Equity am: balance 1000, lo -1500 -> equity -500; margin_used 2000 -> level -500/2000*100 = -25% -> stop_out. free_margin = -500-2000 = -2500: khong mo them, khong rut.
11. margin_used = 0: level = None, trang thai ok (ke ca khi equity am: khong co vi the de cat).
12. Hoa hong 3 tang: goc R(id1) rebate 8, giua M(id2) rebate 5, la L(id3) rebate 3; khach cua L, lots 2.5.
    L = 3*2.5 = 7.5; M = (5-3)*2.5 = 5; R = (8-5)*2.5 = 7.5; tong = 20 = 8*2.5 (tran).
    Khach cua M: M = 5*2.5 = 12.5, R = (8-5)*2.5 = 7.5. Khach cua R: R = 8*2.5 = 20.
13. Lam tron hoa hong: R rebate 0.5, L rebate 0.33333333, lots 0.03. cum_L = round(0.0099999999) = 0.01; cum_R = 0.015.
    L = 0.01, R = 0.015 - 0.01 = 0.005; tong = 0.015 = round(0.5*0.03) (tong luon khop tran, khong lech 1e-8).
14. Tra hoa hong: FEES -(7.5+5) , vi 11 +7.5, vi 12 +5 (dong 0 bi bo). Cac but toan cua moi giao dich cong lai = 0.
15. Ky quy so le: 0.01 lot * 100 * 1234.5678901234 * 0.05 = 61.72839450617 -> 61.72839451 (lam tron den 8 so).
    Ky quy toi thieu: 0.01 * 1 * 1 * 0.000001 = 0.00000001. Don bay 200x (rate 0.005), 100 lot @2000 vang: 100*100*2000*0.005 = 100000.
16. May trang thai nap/rut: pending->approved (admin/manager, khac chu yeu cau)->completed. Rut 2000 khi free_margin 5000 va dang cho 3000:
    2000+3000 = 5000 <= 5000 -> hop le; 2000.00000001 -> bi tu choi. completed/rejected/cancelled khong chuyen tiep; client khong tu duyet.
17. HALF_EVEN: 0.000000005 -> 0.00000000; 0.000000015 -> 0.00000002; 0.000000025 -> 0.00000002.
