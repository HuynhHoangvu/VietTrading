-- Thêm nhóm 'fx' (ngoại hối mô phỏng neo tỷ giá ECB). MODIFY lặp lại nhiều lần vẫn an toàn.
ALTER TABLE instruments MODIFY grp ENUM('metal','energy','agri','crypto','index','equity','fx') NOT NULL;
