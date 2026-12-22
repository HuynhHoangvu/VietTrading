-- Thêm nhóm 'equity' (cổ phiếu và quỹ ETF dạng hợp đồng vĩnh cửu của OKX). MODIFY lặp lại nhiều lần vẫn an toàn.
ALTER TABLE instruments MODIFY grp ENUM('metal','energy','agri','crypto','index','equity') NOT NULL;
