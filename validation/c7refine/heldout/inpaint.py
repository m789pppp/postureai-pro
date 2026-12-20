# remove the drawn physio dots from a marked photo (so the detector cannot see them); also returns the physio points
import sys,cv2,numpy as np
sys.path.insert(0,'/home/claude/mlwork'); import process as P
def clean(src,dst):
    im=cv2.imread(src); hsv=cv2.cvtColor(im,cv2.COLOR_BGR2HSV)
    m=((hsv[...,2]>200)&(hsv[...,1]<60)).astype(np.uint8)
    n,lab,st,cen=cv2.connectedComponentsWithStats(((hsv[...,2]>230)&(hsv[...,1]<30)).astype(np.uint8))
    mask=np.zeros(im.shape[:2],np.uint8)
    for i in range(1,n):
        x,y,w,h,a=st[i]
        if 871<=a<=873: cv2.circle(mask,(int(cen[i][0]),int(cen[i][1])),24,255,-1)   # dot + its dark rim
    out=cv2.inpaint(im,mask,9,cv2.INPAINT_TELEA); cv2.imwrite(dst,out,[cv2.IMWRITE_JPEG_QUALITY,97])
    return P.physio(src)
if __name__=="__main__":
    print(clean(sys.argv[1],sys.argv[2]))
