import React, { createContext, useState, useEffect, useContext } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";

const backendUrl = import.meta.env.VITE_BACKEND_URL;

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const navigate = useNavigate();
  const [token, setToken] = useState(null);
  const [userType, setUserType] = useState(null); // Adding userType state
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const userType = localStorage.getItem("userType");
    if (token && userType) {
      setToken(token);
      setUserType(userType);
    }
    setLoading(false);
  }, []);

  const loginUser = async (email, password, userType) => {
    try {
      const response = await axios.post(
        backendUrl + "/auth/login",
        {
          email,
          password,
        }
      );
      localStorage.setItem("token", response.data.token);
      localStorage.setItem("userType", response.data.userType);
      setToken(response.data.token);
      setUserType(response.data.userType);
      navigate("/");
      return { succes: "Login successful" };
    } catch (error) {
      if (error.response && error.response.data) {
        return { error: error.response.data.message };
      } else {
        return { error: "Дојде до грешка, обидете се подоцна" };
      }
    }
  };

  const registerUser = async (user, userType) => {
    const passwordRegex = /^(?=.*[A-ZА-Ш]).{8,}$/i;
    if (!passwordRegex.test(user.password)) {
      return {
        error: "Лозинката мора да има најмалку 8 карактери и една голема буква",
      };
    }
    try {
      const response = await axios.post(
        `${backendUrl}/auth/register/${userType}`,
        {
          email: user.email,
          password: user.password,
          name: user.name,
          phone_num: user.phone,
        }
      );
      return {
        success:
          "Успешно е креиран вашиот профил, ќе бидете пренасочени на страната за најава",
      };
    } catch (error) {
      if (error.response && error.response.data) {
        return {
          error: error.response.data.message,
        };
      } else {
        return {
          error: "Дојде до грешка, обидете се подоцна",
        };
      }
    }
  };

  const logoutUser = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("userType");
    setToken(null);
    setUserType(null);
    navigate("/login");
  };

  const switchUserType = async (nextUserType) => {
    try {
      const response = await axios.post(
        `${backendUrl}/auth/switch-role`,
        { userType: nextUserType },
        { headers: { Authorization: token } }
      );

      localStorage.setItem("token", response.data.token);
      localStorage.setItem("userType", response.data.userType);
      setToken(response.data.token);
      setUserType(response.data.userType);
      navigate("/");
      return { success: true };
    } catch (error) {
      return {
        error:
          error.response?.data?.error ||
          "Unable to switch account type. Please try again.",
      };
    }
  };

  const isLoggedIn = () => {
    return !!(userType && token);
  };

  return (
    <AuthContext.Provider
      value={{
        loginUser,
        logoutUser,
        switchUserType,
        userType,
        token,
        loading,
        registerUser,
        isLoggedIn,
      }}
    >
      {loading ? <></> : children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => React.useContext(AuthContext);
