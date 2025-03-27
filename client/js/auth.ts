const UserStorage = {
	// Simple encryption using Base64 - for production, use a more robust solution
	encrypt(data) {
		try {
			return btoa(JSON.stringify(data));
		} catch (e) {
			console.error('Encryption failed:', e);
			return null;
		}
	},

	decrypt(encoded) {
		try {
			return JSON.parse(atob(encoded));
		} catch (e) {
			console.error('Decryption failed:', e);
			return null;
		}
	},

	saveUser(userData) {
		const encrypted = this.encrypt(userData);
		if (encrypted) {
			localStorage.setItem('userData', encrypted);
		}
	},

	getUser() {
		const encrypted = localStorage.getItem('userData');
		if (!encrypted) return null;
		return this.decrypt(encrypted);
	},

	clearUser() {
		localStorage.removeItem('userData');
	},
};
